import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SquareOrder } from './orders'
import { saveTokens, upsertConnection } from './server-db'
import { BACKFILL_DAYS, CHUNK_DAYS, REAGGREGATE_DAYS, syncConnection } from './sync'

type Row = Record<string, unknown>

/** In-memory stand-in for the slice of the Supabase query builder that sync uses. */
function fakeDb(opts: { failInsertOn?: () => boolean } = {}) {
  const tables: Record<string, Row[]> = { sq_connections: [], sq_tokens: [], sq_events: [], sq_sales_daily: [], sq_catalog: [] }
  const pk: Record<string, string[]> = { sq_connections: ['owner_id', 'env', 'merchant_id'], sq_tokens: ['connection_id'], sq_catalog: ['connection_id', 'variation_id'] }
  const calls: string[] = []
  const db = {
    from(name: string) {
      const filters: ((r: Row) => boolean)[] = []
      let op: 'select' | 'update' | 'delete' | 'upsert' | 'insert' = 'select'
      let payload: Row | Row[] = {}
      const matches = (r: Row) => filters.every((f) => f(r))
      const run = () => {
        const rows = tables[name]
        if (op === 'select') return { data: rows.filter(matches), error: null }
        if (op === 'update') { rows.filter(matches).forEach((r) => Object.assign(r, payload)); return { data: null, error: null } }
        if (op === 'delete') { tables[name] = rows.filter((r) => !matches(r)); calls.push(`delete:${name}`); return { data: null, error: null } }
        if (op === 'insert') {
          calls.push(`insert:${name}`)
          if (name === 'sq_sales_daily' && opts.failInsertOn?.()) return { data: null, error: { message: 'boom' } }
          for (const p of Array.isArray(payload) ? payload : [payload]) {
            const keys = name === 'sq_sales_daily' ? ['connection_id', 'day', 'product_key'] : null
            if (keys && rows.some((r) => keys.every((k) => r[k] === p[k]))) return { data: null, error: { message: 'duplicate key' } }
            rows.push({ ...p })
          }
          return { data: null, error: null }
        }
        const keys = pk[name]
        let last: Row | null = null
        for (const p of Array.isArray(payload) ? payload : [payload]) {
          const existing = rows.find((r) => keys.every((k) => r[k] === p[k]))
          if (existing) { Object.assign(existing, p); last = existing } else { last = { id: `id-${rows.length + 1}`, ...p }; rows.push(last) }
        }
        return { data: last, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return builder },
        gte: (c: string, v: string) => { filters.push((r) => (r[c] as string) >= v); return builder },
        lt: (c: string, v: string) => { filters.push((r) => (r[c] as string) < v); return builder },
        update: (p: Row) => { op = 'update'; payload = p; return builder },
        delete: () => { op = 'delete'; return builder },
        insert: (p: Row | Row[]) => { op = 'insert'; payload = p; return builder },
        upsert: (p: Row | Row[]) => { op = 'upsert'; payload = p; return builder },
        single: async () => run(),
        maybeSingle: async () => ({ data: (run().data as Row[])?.[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
      }
      return builder
    },
  }
  return { db: db as unknown as SupabaseClient, tables, calls }
}

const NOW = new Date('2026-11-04T20:00:00Z') // 12:00 on 2026-11-04 in Los Angeles
const TODAY = '2026-11-04'

beforeEach(() => {
  vi.stubEnv('SQUARE_TOKEN_KEY', randomBytes(32).toString('base64'))
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'sb-id')
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 'sb-secret')
  vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
})
afterEach(() => vi.unstubAllEnvs())

async function setup(orders: SquareOrder[], dbOpts: Parameters<typeof fakeDb>[0] = {}, syncCursor: string | null = null) {
  const f = fakeDb(dbOpts)
  const conn = await upsertConnection(f.db, { ownerId: 'u1', env: 'sandbox', merchantId: 'M1', locationId: 'L1', locationName: 'Main', currency: 'USD' })
  f.tables.sq_connections[0].sync_cursor = syncCursor
  await saveTokens(f.db, conn.id, { accessToken: 'made-up-access', refreshToken: 'made-up-refresh', expiresAt: new Date('2027-06-01T00:00:00Z'), scopes: ['ORDERS_READ'] })

  const searches: { start: string; end: string }[] = []
  const fetchFn = vi.fn().mockImplementation(async (url: string, init: { body?: string }) => {
    const path = new URL(url).pathname
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    if (path === '/v2/locations') return ok({ locations: [{ id: 'L1', name: 'Main', status: 'ACTIVE', currency: 'USD', timezone: 'America/Los_Angeles' }] })
    if (path === '/v2/orders/search') {
      const rng = JSON.parse(init.body as string).query.filter.date_time_filter.closed_at
      searches.push({ start: rng.start_at, end: rng.end_at })
      return ok({ orders: orders.filter((o) => o.closed_at! >= rng.start_at && o.closed_at! < rng.end_at) })
    }
    if (path === '/v2/catalog/list') {
      return ok({
        objects: [{ type: 'ITEM', id: 'I1', item_data: { name: 'Latte', variations: [{ type: 'ITEM_VARIATION', id: 'V1', version: 3, item_variation_data: { name: 'Regular', price_money: { amount: 450, currency: 'USD' } } }] } }],
      })
    }
    return new Response('{}', { status: 404 })
  })
  const sync = (o: Parameters<typeof syncConnection>[2] = {}) =>
    syncConnection(f.db, conn.id, { now: NOW, fetchFn: fetchFn as unknown as typeof fetch, sleep: async () => {}, ...o })
  return { ...f, conn, searches, fetchFn, sync, cursor: () => f.tables.sq_connections[0].sync_cursor as string | null }
}

const sale = (closed_at: string, price = 450, qty = '2'): SquareOrder => ({
  id: `o-${closed_at}`,
  state: 'COMPLETED',
  closed_at,
  line_items: [{ name: 'Latte', catalog_object_id: 'V1', quantity: qty, base_price_money: { amount: price, currency: 'USD' }, gross_sales_money: { amount: price * Number(qty) }, total_discount_money: { amount: 0 } }],
})

describe('syncConnection', () => {
  it('constants', () => {
    expect([BACKFILL_DAYS, CHUNK_DAYS, REAGGREGATE_DAYS]).toEqual([365, 14, 3])
  })

  it('first sync backfills in contiguous 14-day chunks and stops at maxChunks without finishing', async () => {
    const s = await setup([sale('2026-10-01T18:00:00Z')])
    const out = await s.sync({ maxChunks: 2 })
    expect(out.done).toBe(false)
    expect(s.searches).toHaveLength(2)
    expect(s.searches[0].start).toBe('2025-11-04T08:00:00.000Z') // 365 days before 2026-11-04, midnight Pacific (PST)
    expect(s.searches[0].end).toBe(s.searches[1].start)
    expect(out.daysWritten).toBe(28)
    expect(out.throughDay).toBe('2025-12-01')
    expect(s.cursor()).toBe('2025-12-01')
    expect(out.catalogRows).toBe(0)
    expect(s.tables.sq_catalog).toHaveLength(0)
    expect(s.tables.sq_connections[0].last_sync_at ?? null).toBeNull()
    expect(s.tables.sq_events).toHaveLength(0)
  })

  it('completes a first sync across calls, ends at now, and writes catalog, last_sync_at and an event', async () => {
    const s = await setup([sale('2026-10-01T18:00:00Z'), sale('2026-11-04T18:00:00Z', 500, '1')])
    let out = await s.sync({ maxChunks: 10 })
    let guard = 0
    while (!out.done && guard++ < 20) out = await s.sync({ maxChunks: 10 })
    expect(out.done).toBe(true)
    expect(out.throughDay).toBe(TODAY)
    expect(s.cursor()).toBe(TODAY)
    expect(s.searches.at(-1)?.end).toBe(NOW.toISOString())
    expect(s.tables.sq_sales_daily.map((r) => [r.day, r.units, r.price])).toEqual([
      ['2026-10-01', 2, 4.5],
      ['2026-11-04', 1, 5],
    ])
    expect(s.tables.sq_sales_daily[0].connection_id).toBe(s.conn.id)
    expect(out.catalogRows).toBe(1)
    expect(s.tables.sq_catalog).toEqual([expect.objectContaining({ connection_id: s.conn.id, variation_id: 'V1', item_id: 'I1', name: 'Latte', price_cents: 450, currency: 'USD', version: 3 })])
    expect(s.tables.sq_catalog[0]).not.toHaveProperty('has_location_override_price')
    expect(s.tables.sq_connections[0].last_sync_at).toBe(NOW.toISOString())
    expect(s.tables.sq_events).toHaveLength(1)
    expect(s.tables.sq_events[0]).toMatchObject({ kind: 'synced', detail: { rows: 2 } })
    expect(JSON.stringify(s.fetchFn.mock.calls)).not.toContain('customer')
  })

  it('resumes from the cursor minus REAGGREGATE_DAYS and finishes', async () => {
    const s = await setup([sale('2026-11-02T18:00:00Z', 450, '3')], {}, '2026-10-25')
    const out = await s.sync()
    expect(out.done).toBe(true)
    // Window starts 2026-10-22 (cursor - 3) and is exactly 14 days to today, so one chunk ending at now.
    expect(s.searches).toEqual([{ start: '2026-10-22T07:00:00.000Z', end: NOW.toISOString() }])
    expect(out.daysWritten).toBe(14)
    expect(out.throughDay).toBe(TODAY)
    expect(s.tables.sq_sales_daily.map((r) => r.day)).toEqual(['2026-11-02'])
  })

  it('replaces the days idempotently on re-run, picking up late orders and dropping vanished ones', async () => {
    const orders = [sale('2026-11-02T18:00:00Z', 450, '3'), sale('2026-11-03T18:00:00Z', 450, '1')]
    const s = await setup(orders, {}, '2026-11-03')
    await s.sync()
    const first = JSON.stringify(s.tables.sq_sales_daily)
    await s.sync()
    expect(JSON.stringify(s.tables.sq_sales_daily)).toBe(first)
    expect(s.tables.sq_sales_daily).toHaveLength(2)

    orders.push(sale('2026-11-03T20:00:00Z', 450, '4')) // a late/offline order arrives
    orders.shift() // and one of the earlier ones disappears from the window
    await s.sync()
    expect(s.tables.sq_sales_daily.map((r) => [r.day, r.units])).toEqual([['2026-11-03', 5]])
  })

  it('does not advance the cursor when a chunk fails, and leaves no half-written chunk', async () => {
    let inserts = 0
    const s = await setup([sale('2025-11-10T18:00:00Z'), sale('2025-12-10T18:00:00Z')], { failInsertOn: () => ++inserts === 2 })
    // chunk 1 (Nov 4 - Nov 17) has a row; chunk 2 (Nov 18 - Dec 1) has none so does not insert; chunk 3 has a row and fails.
    await expect(s.sync({ maxChunks: 10 })).rejects.toThrow(/saving sales rows/)
    expect(s.cursor()).toBe('2025-12-01') // chunks before the failure were committed
    expect(s.tables.sq_sales_daily.map((r) => r.day)).toEqual(['2025-11-10'])
    expect(s.tables.sq_connections[0].last_sync_at ?? null).toBeNull()
    expect(s.tables.sq_events).toHaveLength(0)
  })

  it('keeps the cursor untouched when the very first chunk fails', async () => {
    const s = await setup([sale('2025-11-10T18:00:00Z')], { failInsertOn: () => true })
    await expect(s.sync()).rejects.toThrow()
    expect(s.cursor() ?? null).toBeNull()
    expect(s.tables.sq_sales_daily).toHaveLength(0)
  })

  it('does not advance the cursor when Square search fails', async () => {
    const s = await setup([])
    s.fetchFn.mockImplementation(async (url: string) => {
      const path = new URL(url).pathname
      if (path === '/v2/locations') return new Response(JSON.stringify({ locations: [{ id: 'L1', timezone: 'America/Los_Angeles' }] }), { status: 200 })
      return new Response(JSON.stringify({ errors: [{ code: 'FORBIDDEN' }] }), { status: 403 })
    })
    await expect(s.sync()).rejects.toMatchObject({ status: 403 })
    expect(s.cursor() ?? null).toBeNull()
  })

  it('falls back to UTC when the location has no usable timezone', async () => {
    const s = await setup([sale('2026-11-04T03:30:00Z')], {}, '2026-11-03')
    const base = s.fetchFn.getMockImplementation()!
    s.fetchFn.mockImplementation(async (url: string, init: { body?: string }) => {
      if (new URL(url).pathname === '/v2/locations') return new Response(JSON.stringify({ locations: [{ id: 'L1', timezone: 'Mars/Olympus' }] }), { status: 200 })
      return base(url, init)
    })
    await s.sync()
    expect(s.tables.sq_sales_daily.map((r) => r.day)).toEqual(['2026-11-04'])
  })
})
