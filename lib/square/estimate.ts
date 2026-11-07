// Server only. Turns a connection's stored product-day sales into one engine estimate and stores the reply.
// The engine only ever sees product names, dates, prices, units and (when known) unit costs, plus a fixed
// business description. Never a street address, coordinates, a merchant id or a location id. The connection id
// is sent as the opaque business_id (a random uuid that means nothing outside this app).
import type { SupabaseClient } from '@supabase/supabase-js'

export const MIN_DISTINCT_DAYS = 30
export const MAX_ROWS = 25_000
export const KEEP_RESULTS = 3
export const ENGINE_TIMEOUT_MS = 50_000
const PAGE = 1000

export type EstimateFailure = 'engine_not_configured' | 'not_enough_data' | 'engine_failed'
export type EstimateOutcome = { ok: true; computedAt: string; rows: number } | { ok: false; reason: EstimateFailure }

type SalesRow = {
  day: string
  product_key: string
  product_name: string
  units: number | string
  price: number | string
  discount_pct: number | string | null
  promo_flag: boolean | null
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** Reads the most recent MAX_ROWS rows, oldest first. Pages newest-first so the cap keeps the newest. */
async function readSales(db: SupabaseClient, connectionId: string): Promise<SalesRow[]> {
  const out: SalesRow[] = []
  for (let from = 0; out.length < MAX_ROWS; from += PAGE) {
    const { data, error } = await db
      .from('sq_sales_daily')
      .select('day, product_key, product_name, units, price, discount_pct, promo_flag')
      .eq('connection_id', connectionId)
      .order('day', { ascending: false })
      .order('product_key', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error('Database error while reading sales')
    const page = (data ?? []) as SalesRow[]
    out.push(...page)
    if (page.length < PAGE) break
  }
  return out.slice(0, MAX_ROWS).reverse()
}

async function readCosts(db: SupabaseClient, connectionId: string): Promise<Map<string, number>> {
  const { data, error } = await db.from('sq_costs').select('variation_id, unit_cost').eq('connection_id', connectionId)
  if (error) throw new Error('Database error while reading costs')
  const costs = new Map<string, number>()
  for (const r of (data ?? []) as { variation_id: string; unit_cost: number | string }[]) {
    const c = num(r.unit_cost)
    if (c !== null && c >= 0) costs.set(r.variation_id, c)
  }
  return costs
}

/** The engine names products by `product_id`, so we send the human name. Two keys sharing a name get a suffix. */
function nameMap(rows: SalesRow[]): Map<string, string> {
  const nameOf = new Map<string, string>() // product_key -> display name
  const keysByName = new Map<string, string[]>()
  for (const r of rows) {
    if (nameOf.has(r.product_key)) continue
    const name = (r.product_name || '').trim() || 'Item'
    nameOf.set(r.product_key, name)
    keysByName.set(name, [...(keysByName.get(name) ?? []), r.product_key])
  }
  for (const [name, keys] of keysByName) {
    if (keys.length < 2) continue
    keys.sort().forEach((k, i) => {
      if (i > 0) nameOf.set(k, `${name} (${i + 1})`)
    })
  }
  return nameOf
}

export function buildObservations(rows: SalesRow[], costs: Map<string, number>, names: Map<string, string>) {
  const hasCost = rows.some((r) => costs.has(r.product_key))
  const hasDiscount = rows.some((r) => num(r.discount_pct) !== null)
  const hasPromo = rows.some((r) => r.promo_flag === true)
  const columns = ['product_id', 'date', 'price', 'units']
  if (hasCost) columns.push('unit_cost')
  if (hasDiscount) columns.push('discount_pct')
  if (hasPromo) columns.push('promo_flag')
  return {
    columns,
    rows: rows.map((r) => {
      const row: (string | number | boolean | null)[] = [names.get(r.product_key) ?? r.product_name, r.day, Number(r.price), Number(r.units)]
      if (hasCost) row.push(costs.get(r.product_key) ?? null)
      if (hasDiscount) row.push(num(r.discount_pct))
      if (hasPromo) row.push(r.promo_flag === true)
      return row
    }),
  }
}

function versionText(v: unknown): string | null {
  if (typeof v === 'string') return v.slice(0, 200)
  if (v && typeof v === 'object') {
    try {
      return JSON.stringify(v).slice(0, 200)
    } catch {
      return null
    }
  }
  return null
}

const STATUSES = ['ok', 'insufficient_data', 'no_price_variation']

export async function runEstimate(
  db: SupabaseClient,
  connectionId: string,
  opts: { fetchFn?: typeof fetch; now?: Date } = {},
): Promise<EstimateOutcome> {
  const url = process.env.LAEE_ENGINE_URL
  const key = process.env.LAEE_API_KEY
  if (!url || !key) return { ok: false, reason: 'engine_not_configured' }

  const rows = await readSales(db, connectionId)
  if (new Set(rows.map((r) => r.day)).size < MIN_DISTINCT_DAYS) return { ok: false, reason: 'not_enough_data' }
  const costs = await readCosts(db, connectionId)
  const names = nameMap(rows)

  const body = {
    business: { business_id: connectionId, industry: 'other', country_code: null, competition_scope: 'local' },
    observations: buildObservations(rows, costs, names),
    options: { include_view: true },
  }

  let payload: Record<string, unknown>
  try {
    const res = await (opts.fetchFn ?? fetch)(`${url.replace(/\/+$/, '')}/api/v1/estimate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS),
      cache: 'no-store',
    })
    if (!res.ok) return { ok: false, reason: 'engine_failed' }
    const json: unknown = await res.json().catch(() => null)
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, reason: 'engine_failed' }
    payload = json as Record<string, unknown>
    if (typeof payload.status !== 'string' || !STATUSES.includes(payload.status)) return { ok: false, reason: 'engine_failed' }
  } catch {
    return { ok: false, reason: 'engine_failed' }
  }

  // Lets the write-back step (a later PR) map a product shown by name back to its Square variation.
  const productKeys: Record<string, string> = {}
  for (const [k, n] of names) productKeys[n] = k

  const computedAt = (opts.now ?? new Date()).toISOString()
  const { error } = await db.from('sq_results').insert({
    connection_id: connectionId,
    computed_at: computedAt,
    engine_version: versionText(payload.model_version),
    payload: { ...payload, sq_product_keys: productKeys },
  })
  if (error) throw new Error('Database error while saving the result')

  await prune(db, connectionId)
  return { ok: true, computedAt, rows: rows.length }
}

/** Keeps the newest KEEP_RESULTS results. A failure here never fails the estimate. */
async function prune(db: SupabaseClient, connectionId: string): Promise<void> {
  try {
    const { data, error } = await db
      .from('sq_results')
      .select('id')
      .eq('connection_id', connectionId)
      .order('computed_at', { ascending: false })
      .range(KEEP_RESULTS, KEEP_RESULTS + 99)
    if (error || !data?.length) return
    await db
      .from('sq_results')
      .delete()
      .eq('connection_id', connectionId)
      .in('id', (data as { id: string }[]).map((r) => r.id))
  } catch {
    // Old results are harmless; they are pruned on the next run.
  }
}
