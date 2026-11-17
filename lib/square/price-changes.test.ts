import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { measuredView } from '@/lib/__fixtures__/view'

const m = vi.hoisted(() => ({
  getValidAccessToken: vi.fn(),
  setVariationPrice: vi.fn(),
}))

vi.mock('./server-db', () => ({
  getValidAccessToken: m.getValidAccessToken,
  logEvent: async (db: { from: (t: string) => { insert: (r: unknown) => Promise<unknown> } }, connection_id: string, kind: string, detail: unknown) => {
    await db.from('sq_events').insert({ connection_id, kind, detail })
  },
}))
vi.mock('./catalog', async (orig) => {
  const real = await orig<typeof import('./catalog')>()
  return { ...real, setVariationPrice: m.setVariationPrice }
})

import { PriceWriteRefused } from './catalog'
import { approvePriceChange } from './price-changes'

type Row = Record<string, unknown>

/** In-memory stand-in for the query-builder calls price-changes makes, with a unique idempotency_key. */
function fakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = { sq_connections: [], sq_results: [], sq_catalog: [], sq_proposals: [], sq_events: [], ...seed }
  let nextId = 1
  const db = {
    from(name: string) {
      const filters: ((r: Row) => boolean)[] = []
      let op: 'select' | 'insert' | 'update' = 'select'
      let payload: Row = {}
      let orderBy: [string, boolean] | null = null
      let limit = Infinity
      const run = () => {
        const rows = tables[name]
        if (op === 'insert') {
          if (name === 'sq_proposals' && rows.some((r) => r.idempotency_key === payload.idempotency_key)) {
            return { data: null, error: { code: '23505', message: 'duplicate key' } }
          }
          const row = { id: `p${nextId++}`, ...payload }
          rows.push(row)
          return { data: [row], error: null }
        }
        const hit = rows.filter((r) => filters.every((f) => f(r)))
        if (op === 'update') {
          hit.forEach((r) => Object.assign(r, payload))
          return { data: hit, error: null }
        }
        let out = [...hit]
        if (orderBy) {
          const [c, asc] = orderBy
          out.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (asc ? 1 : -1))
        }
        out = out.slice(0, limit)
        return { data: out, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (p: Row) => { op = 'insert'; payload = p; return builder },
        update: (p: Row) => { op = 'update'; payload = p; return builder },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return builder },
        order: (c: string, o: { ascending: boolean }) => { orderBy = [c, o.ascending]; return builder },
        limit: (n: number) => { limit = n; return builder },
        maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error } },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
      }
      return builder
    },
  }
  return { db: db as unknown as SupabaseClient, tables }
}

const CONN = { id: 'c1', owner_id: 'u1', env: 'sandbox', status: 'active', currency: 'USD', writeback_confirmed_at: '2026-11-01T00:00:00Z' }
const NOW = new Date('2026-11-14T12:00:00Z')

function setup(over: { conn?: Partial<typeof CONN>; catalogCents?: number; keys?: Record<string, string>; computedAt?: string } = {}) {
  const connection = { ...CONN, ...over.conn }
  m.getValidAccessToken.mockResolvedValue({ accessToken: 'tok', connection })
  return fakeDb({
    sq_connections: [connection],
    sq_results: [
      { id: 'r-old', connection_id: 'c1', computed_at: '2026-11-01T00:00:00Z', payload: { view: { ...measuredView, inbox: [] } } },
      { id: 'r1', connection_id: 'c1', computed_at: over.computedAt ?? '2026-11-14T06:00:00Z', payload: { view: measuredView, sq_product_keys: over.keys ?? { 'Olive Oil': 'V-oil', Coffee: 'V-coffee' } } },
    ],
    sq_catalog: [
      { connection_id: 'c1', variation_id: 'V-oil', item_id: 'I-oil', price_cents: over.catalogCents ?? 1450, currency: 'USD', version: 3 },
      { connection_id: 'c1', variation_id: 'V-coffee', item_id: 'I-coffee', price_cents: 900, currency: 'USD', version: 4 },
    ],
  })
}

const approve = (db: SupabaseClient, recId = 'rec_olive_oil', confirm = false) =>
  approvePriceChange(db, { connectionId: 'c1', userId: 'u1', recId, confirm }, { now: NOW })

beforeEach(() => {
  vi.resetAllMocks()
  m.setVariationPrice.mockResolvedValue({ versionBefore: 3, versionAfter: 9 })
})

describe('approvePriceChange', () => {
  it('writes the engine price for the approved idea and records an applied proposal and an event', async () => {
    const { db, tables } = setup()
    const out = await approve(db)
    expect(out).toEqual({ ok: true, status: 'applied', product: 'Olive Oil', fromCents: 1450, toCents: 1523, currency: 'USD', already: false })
    expect(m.setVariationPrice).toHaveBeenCalledWith(
      'sandbox',
      'tok',
      expect.objectContaining({ itemId: 'I-oil', variationId: 'V-oil', expectedCents: 1450, newCents: 1523, currency: 'USD' }),
      expect.anything(),
    )
    const [p] = tables.sq_proposals
    expect(p).toMatchObject({ status: 'applied', variation_id: 'V-oil', current_cents: 1450, proposed_cents: 1523, approved_by: 'u1', square_version_before: 3, square_version_after: 9, idempotency_key: 'r1:rec_olive_oil' })
    expect(tables.sq_events.map((e) => e.kind)).toEqual(['price_applied'])
    expect(tables.sq_catalog[0].price_cents).toBe(1523)
  })

  it('a second approval of the same idea does not write again', async () => {
    const { db, tables } = setup()
    await approve(db)
    const again = await approve(db)
    expect(again).toMatchObject({ ok: true, already: true, toCents: 1523 })
    expect(m.setVariationPrice).toHaveBeenCalledTimes(1)
    expect(tables.sq_proposals).toHaveLength(1)
  })

  it('needs the owner confirmation once, then records it', async () => {
    const { db, tables } = setup({ conn: { writeback_confirmed_at: null as unknown as string } })
    expect(await approve(db)).toEqual({ ok: false, reason: 'confirm_needed' })
    expect(m.setVariationPrice).not.toHaveBeenCalled()
    expect((await approve(db, 'rec_olive_oil', true)).ok).toBe(true)
    expect(tables.sq_connections[0].writeback_confirmed_at).toBe(NOW.toISOString())
  })

  it.each([
    ['rec_bread', 'idea_not_found'], // held ideas are not in the inbox
    ['rec_biscuits', 'not_a_price_change'], // guarded
    ['rec_soap', 'below_floor'],
    ['rec_missing', 'idea_not_found'],
  ])('refuses %s with %s and writes nothing', async (recId, reason) => {
    const { db, tables } = setup()
    expect(await approve(db, recId)).toEqual({ ok: false, reason })
    expect(m.setVariationPrice).not.toHaveBeenCalled()
    expect(tables.sq_proposals).toHaveLength(0)
  })

  it('refuses a product it cannot map to the catalog, and a step bigger than the safety stop', async () => {
    expect(await approve(setup({ keys: {} }).db)).toEqual({ ok: false, reason: 'not_in_catalog' })
    expect(await approve(setup({ catalogCents: 1000 }).db)).toEqual({ ok: false, reason: 'step_too_large' })
    expect(m.setVariationPrice).not.toHaveBeenCalled()
  })

  it('refuses ideas from a result more than a week old', async () => {
    expect(await approve(setup({ computedAt: '2026-11-06T00:00:00Z' }).db)).toEqual({ ok: false, reason: 'result_too_old' })
    expect(m.setVariationPrice).not.toHaveBeenCalled()
  })

  it('refuses a connection that is not active', async () => {
    expect(await approve(setup({ conn: { status: 'error' } }).db)).toEqual({ ok: false, reason: 'not_active' })
  })

  it('marks the proposal failed when Square refuses, and lets the owner try again', async () => {
    const { db, tables } = setup()
    m.setVariationPrice.mockRejectedValueOnce(new PriceWriteRefused('price_changed_in_square'))
    expect(await approve(db)).toEqual({ ok: false, reason: 'price_changed_in_square' })
    expect(tables.sq_proposals[0]).toMatchObject({ status: 'failed', error: 'price_changed_in_square' })
    expect(tables.sq_events.map((e) => e.kind)).toEqual(['price_failed'])

    expect((await approve(db)).ok).toBe(true)
    expect(tables.sq_proposals).toHaveLength(1)
    expect(tables.sq_proposals[0].status).toBe('applied')
  })

  it('answers in_progress while another request holds a fresh approval, and rethrows unexpected errors', async () => {
    const { db, tables } = setup()
    tables.sq_proposals.push({ id: 'p0', idempotency_key: 'r1:rec_olive_oil', status: 'approved', approved_at: NOW.toISOString(), current_cents: 1450, proposed_cents: 1523 })
    expect(await approve(db)).toEqual({ ok: false, reason: 'in_progress' })

    const s2 = setup()
    m.setVariationPrice.mockRejectedValueOnce(new Error('boom'))
    await expect(approve(s2.db)).rejects.toThrow('boom')
    expect(s2.tables.sq_proposals[0].status).toBe('failed')
  })
})
