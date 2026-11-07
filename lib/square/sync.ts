// Server only. Chunked, resumable Square sales sync: product-day aggregates only, no raw orders or customer data.
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchCatalogVariations } from './catalog'
import type { SquareFetchOpts } from './client'
import { listLocations } from './oauth'
import { aggregateOrders, searchClosedOrders } from './orders'
import { getValidAccessToken, logEvent } from './server-db'
import { addDays, isValidTimezone, localDay, localDayStart } from './time'

export const BACKFILL_DAYS = 365
export const CHUNK_DAYS = 14
/** Late/offline orders can arrive up to ~72 h after the fact, so every sync re-reads the last few days. */
export const REAGGREGATE_DAYS = 3

const INSERT_BATCH = 500
const DEFAULT_MAX_CHUNKS = 3

export type SyncResult = { done: boolean; throughDay: string | null; daysWritten: number; catalogRows: number }

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`Database error while ${what}${error?.message ? `: ${error.message}` : ''}`)
}

function daysBetween(from: string, toExcl: string): number {
  return Math.round((Date.parse(toExcl) - Date.parse(from)) / 86_400_000)
}

export async function syncConnection(
  db: SupabaseClient,
  connectionId: string,
  opts: { now?: Date; maxChunks?: number; fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<SyncResult> {
  const now = opts.now ?? new Date()
  const maxChunks = Math.max(1, Math.floor(opts.maxChunks ?? DEFAULT_MAX_CHUNKS))
  const fetchOpts: SquareFetchOpts = { fetchFn: opts.fetchFn, sleep: opts.sleep }

  const { accessToken, connection } = await getValidAccessToken(db, connectionId, { now, fetchFn: opts.fetchFn })
  const env = connection.env
  if (!connection.location_id) throw new Error('Connection has no Square location')

  // Resolve the location's timezone fresh each call; fall back to UTC if Square omits or garbles it.
  const locations = await listLocations(env, accessToken, fetchOpts)
  const tzRaw = locations.find((l) => l.id === connection.location_id)?.timezone
  const timezone = tzRaw && isValidTimezone(tzRaw) ? tzRaw : 'UTC'

  const today = localDay(now, timezone) as string
  const tomorrow = addDays(today, 1)
  let startDay = connection.sync_cursor ? addDays(connection.sync_cursor, -REAGGREGATE_DAYS) : addDays(today, -BACKFILL_DAYS)
  if (startDay > today) startDay = today

  let throughDay: string | null = connection.sync_cursor
  let chunks = 0
  let daysWritten = 0
  let rowsWritten = 0

  while (startDay <= today && chunks < maxChunks) {
    const endExcl = addDays(startDay, CHUNK_DAYS) > tomorrow ? tomorrow : addDays(startDay, CHUNK_DAYS)
    const startAt = localDayStart(startDay, timezone).toISOString()
    const endAt = endExcl === tomorrow ? now.toISOString() : localDayStart(endExcl, timezone).toISOString()

    const orders = await searchClosedOrders(env, accessToken, connection.location_id, { startAt, endAt }, fetchOpts)
    // An order closing exactly on a chunk boundary must not leak a day this chunk does not own.
    const rows = aggregateOrders(orders, { timezone }).filter((r) => r.day >= startDay && r.day < endExcl)

    const { error: delErr } = await db.from('sq_sales_daily').delete().eq('connection_id', connectionId).gte('day', startDay).lt('day', endExcl)
    if (delErr) fail('clearing a sales chunk', delErr)
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      const batch = rows.slice(i, i + INSERT_BATCH).map((r) => ({ connection_id: connectionId, ...r }))
      const { error: insErr } = await db.from('sq_sales_daily').insert(batch)
      if (insErr) {
        // Best effort: do not leave a half-written chunk. The cursor has not moved, so a retry rewrites it anyway.
        await db.from('sq_sales_daily').delete().eq('connection_id', connectionId).gte('day', startDay).lt('day', endExcl)
        fail('saving sales rows', insErr)
      }
    }

    const lastDay = addDays(endExcl, -1)
    const { error: curErr } = await db.from('sq_connections').update({ sync_cursor: lastDay }).eq('id', connectionId)
    if (curErr) fail('saving the sync cursor', curErr)

    throughDay = lastDay
    daysWritten += daysBetween(startDay, endExcl)
    rowsWritten += rows.length
    startDay = endExcl
    chunks++
  }

  const done = startDay > today
  let catalogRows = 0
  if (done) {
    const variations = await fetchCatalogVariations(env, accessToken, fetchOpts)
    const stamp = now.toISOString()
    for (let i = 0; i < variations.length; i += INSERT_BATCH) {
      const batch = variations.slice(i, i + INSERT_BATCH).map((v) => ({
        connection_id: connectionId,
        variation_id: v.variation_id,
        item_id: v.item_id,
        name: v.name,
        price_cents: v.price_cents,
        currency: v.currency,
        version: v.version,
        updated_at: stamp,
      }))
      const { error } = await db.from('sq_catalog').upsert(batch, { onConflict: 'connection_id,variation_id' })
      if (error) fail('saving the catalog', error)
    }
    catalogRows = variations.length

    const { error: syncErr } = await db.from('sq_connections').update({ last_sync_at: stamp }).eq('id', connectionId)
    if (syncErr) fail('saving the sync time', syncErr)
    await logEvent(db, connectionId, 'synced', { days: daysWritten, rows: rowsWritten })
  }

  return { done, throughDay, daysWritten, catalogRows }
}
