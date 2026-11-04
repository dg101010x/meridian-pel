import { describe, expect, it } from 'vitest'
import { localDate, SQUARE_SCOPES, SquareConnector, type SquareConfig } from './square'
import { collectSales } from './sync'

const config: SquareConfig = { applicationId: 'sq0idp-app', applicationSecret: 'sq0csp-secret', env: 'sandbox', redirectUrl: 'https://app.test/api/connect/square/callback' }
const session = { accessToken: 'EAAA-access', locationId: 'L1', timeZone: 'America/Los_Angeles' }

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown }
type Handler = (c: Call) => { status?: number; body: unknown }

function mockFetch(handlers: Handler[]) {
  const calls: Call[] = []
  let i = 0
  const fetchFn = (async (url: string, init: RequestInit) => {
    const c: Call = {
      method: init.method ?? 'GET',
      url,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    }
    calls.push(c)
    const h = handlers[Math.min(i++, handlers.length - 1)]
    const { status = 200, body } = h(c)
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const money = (amount: number, currency = 'USD') => ({ amount, currency })

describe('OAuth', () => {
  it('builds the authorize URL with our scopes and state on the sandbox host', () => {
    const url = new URL(new SquareConnector({ config }).authorizeUrl('signed.state'))
    expect(url.origin).toBe('https://connect.squareupsandbox.com')
    expect(url.pathname).toBe('/oauth2/authorize')
    expect(url.searchParams.get('client_id')).toBe('sq0idp-app')
    expect(url.searchParams.get('scope')).toBe('MERCHANT_PROFILE_READ ORDERS_READ ITEMS_READ ITEMS_WRITE')
    expect(url.searchParams.get('state')).toBe('signed.state')
    expect(url.searchParams.get('session')).toBeNull()
    expect(SQUARE_SCOPES).toEqual(['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ', 'ITEMS_WRITE'])
  })

  it('uses production host and session=false in production', () => {
    const url = new URL(new SquareConnector({ config: { ...config, env: 'production' } }).authorizeUrl('s'))
    expect(url.origin).toBe('https://connect.squareup.com')
    expect(url.searchParams.get('session')).toBe('false')
  })

  it('exchanges a code for tokens', async () => {
    const { fetchFn, calls } = mockFetch([
      () => ({ body: { access_token: 'EAAA-new', refresh_token: 'EQAA-r', expires_at: '2026-12-04T00:00:00Z', merchant_id: 'M1', token_type: 'bearer' } }),
    ])
    const t = await new SquareConnector({ config, fetchFn }).exchangeCode('code-1')
    expect(t).toEqual({ accessToken: 'EAAA-new', refreshToken: 'EQAA-r', expiresAt: '2026-12-04T00:00:00Z', merchantId: 'M1', scopes: [...SQUARE_SCOPES] })
    expect(calls[0].url).toBe('https://connect.squareupsandbox.com/oauth2/token')
    expect(calls[0].body).toMatchObject({ client_id: 'sq0idp-app', client_secret: 'sq0csp-secret', grant_type: 'authorization_code', code: 'code-1' })
    expect(calls[0].headers['Square-Version']).toBeTruthy()
  })

  it('refreshes and keeps the old refresh token when Square omits it', async () => {
    const { fetchFn, calls } = mockFetch([() => ({ body: { access_token: 'EAAA-2', expires_at: '2027-01-01T00:00:00Z', merchant_id: 'M1' } })])
    const t = await new SquareConnector({ config, fetchFn }).refresh({ accessToken: 'old', refreshToken: 'EQAA-r', expiresAt: null, merchantId: 'M1', scopes: [] })
    expect(calls[0].body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'EQAA-r' })
    expect(t.accessToken).toBe('EAAA-2')
    expect(t.refreshToken).toBe('EQAA-r')
  })

  it('gives a plain error without the secret when the exchange fails', async () => {
    const { fetchFn } = mockFetch([() => ({ status: 401, body: { type: 'unauthorized', message: 'bad code' } })])
    const err = await new SquareConnector({ config, fetchFn }).exchangeCode('x').catch((e) => e)
    expect(err.message).toMatch(/Connect Square again/)
    expect(err.message).not.toContain('sq0csp')
  })
})

describe('SearchOrders', () => {
  const order1 = {
    id: 'o1',
    state: 'COMPLETED',
    // 03:30 UTC on Oct 2 is still Oct 1 in Los Angeles
    closed_at: '2026-10-02T03:30:00Z',
    line_items: [
      { uid: 'a', name: 'Latte', variation_name: 'Regular', quantity: '2', catalog_object_id: 'V1', base_price_money: money(450), gross_sales_money: money(900), total_discount_money: money(0) },
      { uid: 'b', name: 'Latte', variation_name: 'Large', quantity: '1', catalog_object_id: 'V2', base_price_money: money(550), gross_sales_money: money(550), total_discount_money: money(110) },
      { uid: 'c', name: 'Tip jar', quantity: '1', base_price_money: money(100), gross_sales_money: money(100) },
    ],
  }
  const order2 = {
    id: 'o2',
    state: 'COMPLETED',
    closed_at: '2026-10-02T18:00:00Z',
    line_items: [],
    returns: [{ source_order_id: 'o1', return_line_items: [{ uid: 'r', name: 'Latte', quantity: '1', catalog_object_id: 'V1', base_price_money: money(450), gross_return_money: money(450) }] }],
  }
  const batch = {
    objects: [
      { type: 'ITEM_VARIATION', id: 'V1', item_variation_data: { item_id: 'I1', name: 'Regular' } },
      { type: 'ITEM_VARIATION', id: 'V2', item_variation_data: { item_id: 'I1', name: 'Large' } },
    ],
    related_objects: [{ type: 'ITEM', id: 'I1', item_data: { name: 'Latte' } }],
  }

  it('paginates with the cursor and normalises lines', async () => {
    const { fetchFn, calls } = mockFetch([
      () => ({ body: { orders: [order1], cursor: 'next-1' } }),
      () => ({ body: batch }),
      () => ({ body: { orders: [order2] } }),
      () => ({ body: batch }),
    ])
    const sq = new SquareConnector({ config, session, fetchFn })
    const p1 = await sq.fetchSales({ since: '2026-10-01T00:00:00Z', until: '2026-10-03T00:00:00Z', by: 'updated' })
    expect(p1.cursor).toBe('next-1')
    const search = calls[0]
    expect(search.url).toBe('https://connect.squareupsandbox.com/v2/orders/search')
    expect(search.headers.Authorization).toBe('Bearer EAAA-access')
    expect(search.body).toMatchObject({
      location_ids: ['L1'],
      query: {
        filter: { date_time_filter: { updated_at: { start_at: '2026-10-01T00:00:00Z', end_at: '2026-10-03T00:00:00Z' } }, state_filter: { states: ['COMPLETED'] } },
        sort: { sort_field: 'UPDATED_AT', sort_order: 'ASC' },
      },
    })
    expect(p1.lines).toEqual([
      { externalItemId: 'I1', externalVariationId: 'V1', name: 'Latte', date: '2026-10-01', quantity: 2, unitPriceCharged: 4.5, listPrice: 4.5, discounted: false, refunded: false },
      { externalItemId: 'I1', externalVariationId: 'V2', name: 'Latte (Large)', date: '2026-10-01', quantity: 1, unitPriceCharged: 4.4, listPrice: 5.5, discounted: true, refunded: false },
      { externalItemId: 'custom:Tip jar', externalVariationId: null, name: 'Tip jar', date: '2026-10-01', quantity: 1, unitPriceCharged: 1, listPrice: 1, discounted: false, refunded: false },
    ])
    const p2 = await sq.fetchSales({ since: '2026-10-01T00:00:00Z', until: '2026-10-03T00:00:00Z', cursor: 'next-1', by: 'updated' })
    expect((calls[1].url.endsWith('/v2/catalog/batch-retrieve'))).toBe(true)
    expect(calls[2].body).toMatchObject({ cursor: 'next-1' })
    expect(p2.cursor).toBeNull()
    expect(p2.lines).toEqual([
      { externalItemId: 'I1', externalVariationId: 'V1', name: 'Latte', date: '2026-10-02', quantity: 1, unitPriceCharged: 4.5, listPrice: 4.5, discounted: false, refunded: true },
    ])
  })

  it('handles zero-decimal currencies', () => {
    const sq = new SquareConnector({ config, session })
    const lines = sq.normaliseOrder(
      { id: 'o', closed_at: '2026-10-01T03:00:00Z', line_items: [{ name: 'Mochi', quantity: '1', base_price_money: money(300, 'JPY'), gross_sales_money: money(300, 'JPY') }] },
      'Asia/Tokyo',
    )
    expect(lines[0]).toMatchObject({ listPrice: 300, date: '2026-10-01' })
  })

  it('converts to shop-local dates', () => {
    expect(localDate('2026-10-02T03:30:00Z', 'America/Los_Angeles')).toBe('2026-10-01')
    expect(localDate('2026-10-01T22:00:00Z', 'Asia/Tokyo')).toBe('2026-10-02')
  })

  it('backs off and retries on 429', async () => {
    const { fetchFn, calls } = mockFetch([() => ({ status: 429, body: { errors: [{ code: 'RATE_LIMITED' }] } }), () => ({ body: { orders: [] } })])
    const sq = new SquareConnector({ config, session, fetchFn, sleep: async () => {} })
    const page = await sq.fetchSales({ since: 'a', until: 'b' })
    expect(page.lines).toEqual([])
    expect(calls).toHaveLength(2)
  })
})

describe('setPrice', () => {
  const variation = (version: number) => ({
    type: 'ITEM_VARIATION',
    id: 'V1',
    version,
    present_at_all_locations: true,
    item_variation_data: {
      item_id: 'I1',
      name: 'Regular',
      sku: 'LAT-R',
      pricing_type: 'FIXED_PRICING',
      price_money: money(450),
      track_inventory: true,
      location_overrides: [
        { location_id: 'L1', price_money: money(475), track_inventory: true },
        { location_id: 'L2', price_money: money(500) },
      ],
    },
  })
  const other = { type: 'ITEM_VARIATION', id: 'V2', version: 7, item_variation_data: { item_id: 'I1', name: 'Large', price_money: money(550), track_inventory: false } }
  const item = (version: number) => ({
    type: 'ITEM',
    id: 'I1',
    version,
    present_at_all_locations: true,
    item_data: { name: 'Latte', category_id: 'C1', variations: [variation(version), other] },
  })

  it('sends the full item with the new price, versions and an idempotency key', async () => {
    const { fetchFn, calls } = mockFetch([
      () => ({ body: { object: variation(11) } }),
      () => ({ body: { object: item(11) } }),
      () => ({ body: { catalog_object: {} } }),
    ])
    const res = await new SquareConnector({ config, session, fetchFn }).setPrice({ externalVariationId: 'V1', newPrice: 4.95 })
    expect(res).toEqual({ ok: true, oldPrice: 4.75, newPrice: 4.95 })
    expect(calls[1].url).toContain('/v2/catalog/object/I1?include_related_objects=true')
    const upsert = calls[2]
    expect(upsert.method).toBe('POST')
    expect(upsert.url).toBe('https://connect.squareupsandbox.com/v2/catalog/object')
    type V = { version?: number; item_variation_data: Record<string, unknown> }
    const body = upsert.body as { idempotency_key: string; object: { version: number; item_data: { category_id: string; variations: V[] } } }
    expect(body.idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.object.version).toBe(11)
    expect(body.object.item_data.category_id).toBe('C1')
    expect(body.object.item_data.variations).toHaveLength(2)
    const [v1, v2] = body.object.item_data.variations
    expect(v1.version).toBe(11)
    expect(v1.item_variation_data).toMatchObject({ price_money: money(495), track_inventory: true, sku: 'LAT-R' })
    expect(v1.item_variation_data.location_overrides).toEqual([
      { location_id: 'L1', price_money: money(495), track_inventory: true },
      { location_id: 'L2', price_money: money(500) },
    ])
    expect(v2).toEqual(other)
  })

  it('re-reads and retries once on a version conflict, then fails plainly', async () => {
    const conflict = () => ({ status: 400, body: { errors: [{ category: 'INVALID_REQUEST_ERROR', code: 'VERSION_MISMATCH' }] } })
    const { fetchFn, calls } = mockFetch([
      () => ({ body: { object: variation(11) } }),
      () => ({ body: { object: item(11) } }),
      conflict,
      () => ({ body: { object: variation(12) } }),
      () => ({ body: { object: item(12) } }),
      () => ({ body: {} }),
    ])
    const ok = await new SquareConnector({ config, session, fetchFn }).setPrice({ externalVariationId: 'V1', newPrice: 5 })
    expect(ok.ok).toBe(true)
    expect((calls[5].body as { object: { version: number } }).object.version).toBe(12)

    const again = mockFetch([
      () => ({ body: { object: variation(11) } }),
      () => ({ body: { object: item(11) } }),
      conflict,
      () => ({ body: { object: variation(12) } }),
      () => ({ body: { object: item(12) } }),
      conflict,
    ])
    const failed = await new SquareConnector({ config, session, fetchFn: again.fetchFn }).setPrice({ externalVariationId: 'V1', newPrice: 5 })
    expect(failed).toMatchObject({ ok: false, conflict: true })
    expect(failed.ok || failed.reason).toMatch(/changed in Square/)
  })

  it('refuses a price that is not above zero without calling Square', async () => {
    const { fetchFn, calls } = mockFetch([() => ({ body: {} })])
    expect((await new SquareConnector({ config, session, fetchFn }).setPrice({ externalVariationId: 'V1', newPrice: 0 })).ok).toBe(false)
    expect(calls).toHaveLength(0)
  })
})

describe('collectSales', () => {
  it('reads a year on first sync, then rebuilds only touched days', async () => {
    const queries: { by?: string; since: string; until: string }[] = []
    const fake = {
      fetchSales: async (q: { since: string; until: string; by?: 'updated' | 'closed' }) => {
        queries.push(q)
        if (q.by === 'updated') return { lines: [{ date: '2026-10-05' }, { date: '2026-10-03' }], cursor: null }
        return { lines: [{ date: '2026-10-02' }, { date: '2026-10-03' }, { date: '2026-10-04' }, { date: '2026-10-05' }, { date: '2026-10-06' }], cursor: null }
      },
    } as never
    const now = new Date('2026-10-07T00:00:00Z')
    const first = await collectSales(fake, { lastSyncedAt: null, now })
    expect(first.window).toBeNull()
    expect(queries[0]).toMatchObject({ by: 'closed', since: '2025-10-07T00:00:00.000Z' })
    const next = await collectSales(fake, { lastSyncedAt: '2026-10-06T00:00:00Z', now })
    expect(next.window).toEqual({ from: '2026-10-03', to: '2026-10-05' })
    expect(next.lines.map((l) => l.date)).toEqual(['2026-10-03', '2026-10-04', '2026-10-05'])
    expect(next.complete).toBe(true)
  })
})
