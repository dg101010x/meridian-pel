import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runEstimate } from './estimate'

type Sale = {
  day: string
  product_key: string
  product_name: string
  units: number
  price: number
  discount_pct: number | null
  promo_flag: boolean
}
type Result = { id: string; connection_id: string; computed_at: string; engine_version: string | null; payload: Record<string, unknown> }

/** A small in-memory stand-in for the three tables runEstimate touches. Records page requests and deletes. */
function fakeDb(sales: Sale[], costs: { variation_id: string; unit_cost: number }[] = [], results: Result[] = []) {
  const state = { results, ranges: [] as [number, number][], deletedIds: [] as string[], insertError: false }
  const db = {
    from(table: string) {
      const q: Record<string, unknown> = {}
      let desc = false
      let range: [number, number] | null = null
      let del = false
      let inIds: string[] | null = null
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: (col: string, o: { ascending: boolean }) => {
          if (col === 'day' || col === 'computed_at') desc = !o.ascending
          return chain
        },
        range: (a: number, b: number) => {
          range = [a, b]
          state.ranges.push([a, b])
          return chain
        },
        delete: () => {
          del = true
          return chain
        },
        in: (_c: string, ids: string[]) => {
          inIds = ids
          return chain
        },
        insert: (row: Omit<Result, 'id'>) => {
          if (state.insertError) return Promise.resolve({ error: { message: 'boom' } })
          state.results.push({ id: `r${state.results.length + 1}`, ...row })
          return Promise.resolve({ error: null })
        },
        then(resolve: (v: unknown) => void) {
          let data: unknown[] = []
          if (table === 'sq_sales_daily') {
            data = [...sales].sort((a, b) => (desc ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day)))
            if (range) data = data.slice(range[0], range[1] + 1)
          } else if (table === 'sq_costs') {
            data = costs
          } else if (table === 'sq_results') {
            if (del && inIds) {
              state.deletedIds.push(...inIds)
              state.results = state.results.filter((r) => !inIds!.includes(r.id))
              resolve({ error: null })
              return
            }
            data = [...state.results].sort((a, b) => (desc ? b.computed_at.localeCompare(a.computed_at) : a.computed_at.localeCompare(b.computed_at)))
            if (range) data = data.slice(range[0], range[1] + 1).map((r) => ({ id: (r as Result).id }))
          }
          resolve({ data, error: null })
        },
      }
      void q
      return chain
    },
  }
  return { db: db as unknown as SupabaseClient, state }
}

function days(n: number, start = Date.UTC(2026, 0, 1)): string[] {
  return Array.from({ length: n }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10))
}
const sale = (day: string, key = 'V1', name = 'Olive Oil', extra: Partial<Sale> = {}): Sale => ({
  day,
  product_key: key,
  product_name: name,
  units: 3,
  price: 14.5,
  discount_pct: null,
  promo_flag: false,
  ...extra,
})

const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }))
const NOW = new Date('2026-11-05T12:00:00Z')
const ID = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  process.env.LAEE_ENGINE_URL = 'https://engine.test/'
  process.env.LAEE_API_KEY = 'SECRET-ENGINE-KEY'
})
afterEach(() => {
  delete process.env.LAEE_ENGINE_URL
  delete process.env.LAEE_API_KEY
})

describe('runEstimate', () => {
  it('reports engine_not_configured without reading anything', async () => {
    delete process.env.LAEE_API_KEY
    const { db, state } = fakeDb(days(40).map((d) => sale(d)))
    const fetchFn = ok({ status: 'ok' })
    expect(await runEstimate(db, ID, { fetchFn })).toEqual({ ok: false, reason: 'engine_not_configured' })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(state.ranges).toHaveLength(0)
  })

  it('does not call the engine with fewer than 30 distinct days', async () => {
    const { db } = fakeDb(days(29).map((d) => sale(d)))
    const fetchFn = ok({ status: 'ok' })
    expect(await runEstimate(db, ID, { fetchFn })).toEqual({ ok: false, reason: 'not_enough_data' })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('posts the documented body with bearer auth and stores the whole response', async () => {
    const { db, state } = fakeDb(days(40).map((d) => sale(d)))
    const response = { status: 'ok', model_version: { engine: '1.2' }, view: { schema_version: '1' } }
    const fetchFn = ok(response)
    const out = await runEstimate(db, ID, { fetchFn, now: NOW })
    expect(out).toEqual({ ok: true, computedAt: NOW.toISOString(), rows: 40 })

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://engine.test/api/v1/estimate')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer SECRET-ENGINE-KEY')
    const body = JSON.parse(init.body as string)
    expect(body.business).toEqual({ business_id: ID, industry: 'other', country_code: null, competition_scope: 'local' })
    expect(body.options).toEqual({ include_view: true })
    expect(body.observations.columns).toEqual(['product_id', 'date', 'price', 'units'])
    expect(body.observations.rows[0]).toEqual(['Olive Oil', '2026-01-01', 14.5, 3])
    expect(body.observations.rows).toHaveLength(40)

    expect(state.results).toHaveLength(1)
    expect(state.results[0]).toMatchObject({ connection_id: ID, computed_at: NOW.toISOString(), engine_version: '{"engine":"1.2"}' })
    expect(state.results[0].payload).toMatchObject(response)
    expect(state.results[0].payload.sq_product_keys).toEqual({ 'Olive Oil': 'V1' })
  })

  it('adds unit_cost, discount_pct and promo_flag only when present, and sends no forbidden fields', async () => {
    const rows = days(35).map((d, i) => sale(d, 'V1', 'Olive Oil', i === 3 ? { discount_pct: 0.1, promo_flag: true } : {}))
    const { db } = fakeDb(rows, [{ variation_id: 'V1', unit_cost: 9 }])
    const fetchFn = ok({ status: 'ok' })
    await runEstimate(db, ID, { fetchFn, now: NOW })
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body.observations.columns).toEqual(['product_id', 'date', 'price', 'units', 'unit_cost', 'discount_pct', 'promo_flag'])
    expect(body.observations.rows[0]).toEqual(['Olive Oil', '2026-01-01', 14.5, 3, 9, null, false])
    expect(body.observations.rows[3][5]).toBe(0.1)
    expect(body.observations.rows[3][6]).toBe(true)
    const text = JSON.stringify(body)
    for (const forbidden of ['address', 'latitude', 'longitude', 'merchant', 'location', 'V1']) expect(text).not.toContain(forbidden)
  })

  it('leaves unit_cost out when no product has a cost, and null for products without one', async () => {
    const mixed = [...days(35).map((d) => sale(d)), ...days(35).map((d) => sale(d, 'V2', 'Bread'))]
    const none = fakeDb(mixed)
    const f1 = ok({ status: 'ok' })
    await runEstimate(none.db, ID, { fetchFn: f1 })
    expect(JSON.parse((f1.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).observations.columns).not.toContain('unit_cost')

    const some = fakeDb(mixed, [{ variation_id: 'V2', unit_cost: 1.1 }])
    const f2 = ok({ status: 'ok' })
    await runEstimate(some.db, ID, { fetchFn: f2 })
    const b = JSON.parse((f2.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    const oil = b.observations.rows.find((r: unknown[]) => r[0] === 'Olive Oil')
    const bread = b.observations.rows.find((r: unknown[]) => r[0] === 'Bread')
    expect(oil[4]).toBeNull()
    expect(bread[4]).toBe(1.1)
  })

  it('keeps the most recent 25,000 rows when there are more', async () => {
    const all: Sale[] = []
    const d = days(300)
    for (const day of d) for (let p = 0; p < 90; p++) all.push(sale(day, `K${p}`, `P${p}`)) // 27,000 rows
    const { db, state } = fakeDb(all)
    const fetchFn = ok({ status: 'ok' })
    const out = await runEstimate(db, ID, { fetchFn })
    expect(out).toMatchObject({ ok: true, rows: 25_000 })
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body.observations.rows).toHaveLength(25_000)
    const dates = body.observations.rows.map((r: unknown[]) => r[1] as string)
    expect(dates[dates.length - 1]).toBe(d[299]) // newest kept
    expect(dates[0] > d[0]).toBe(true) // the oldest days were dropped
    expect(dates).toEqual([...dates].sort()) // sent oldest first
    const pages = state.ranges.slice(0, 25)
    expect(pages.every(([a, b]) => b - a === 999)).toBe(true)
    expect(pages[24]).toEqual([24_000, 24_999]) // stops reading once it has enough
  })

  it('gives two products with the same name distinct names', async () => {
    const rows = [...days(35).map((d) => sale(d, 'A', 'Tea')), ...days(35).map((d) => sale(d, 'B', 'Tea'))]
    const { db, state } = fakeDb(rows)
    const fetchFn = ok({ status: 'ok' })
    await runEstimate(db, ID, { fetchFn })
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(new Set(body.observations.rows.map((r: unknown[]) => r[0]))).toEqual(new Set(['Tea', 'Tea (2)']))
    expect(state.results[0].payload.sq_product_keys).toEqual({ Tea: 'A', 'Tea (2)': 'B' })
  })

  it('keeps only the 3 newest results', async () => {
    const old: Result[] = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'].map((d, i) => ({
      id: `old${i}`,
      connection_id: ID,
      computed_at: `${d}T00:00:00.000Z`,
      engine_version: null,
      payload: {},
    }))
    const { db, state } = fakeDb(
      days(40).map((d) => sale(d)),
      [],
      old,
    )
    await runEstimate(db, ID, { fetchFn: ok({ status: 'ok' }), now: NOW })
    expect(state.results.map((r) => r.id).sort()).toEqual(['old2', 'old3', 'r5'].sort())
    expect(state.deletedIds.sort()).toEqual(['old0', 'old1'])
  })

  it('maps an engine error, a non-JSON reply, an odd reply and a network failure to engine_failed', async () => {
    const { db, state } = fakeDb(days(40).map((d) => sale(d)))
    const cases: Array<typeof fetch> = [
      vi.fn(async () => new Response('secret detail', { status: 500 })),
      vi.fn(async () => new Response('not json', { status: 200 })),
      vi.fn(async () => new Response('{"status":"weird"}', { status: 200 })),
      vi.fn(async () => {
        throw new Error('connect ECONNREFUSED SECRET-ENGINE-KEY')
      }),
    ]
    for (const fetchFn of cases) expect(await runEstimate(db, ID, { fetchFn })).toEqual({ ok: false, reason: 'engine_failed' })
    expect(state.results).toHaveLength(0)
  })

  it('throws a generic message (no response body, no secrets) when saving fails', async () => {
    const { db, state } = fakeDb(days(40).map((d) => sale(d)))
    state.insertError = true
    const err = await runEstimate(db, ID, { fetchFn: ok({ status: 'ok', note: 'BODY-TEXT' }) }).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    const msg = (err as Error).message
    for (const s of ['BODY-TEXT', 'SECRET-ENGINE-KEY', 'engine.test', 'boom']) expect(msg).not.toContain(s)
  })
})
