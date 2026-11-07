import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aggregateOrders, searchClosedOrders, type SquareLineItem, type SquareOrder } from './orders'
import { addDays, localDay, localDayStart } from './time'

const TZ = 'America/Los_Angeles'
const money = (amount: number) => ({ amount, currency: 'USD' })

function line(over: Partial<SquareLineItem> & { name: string; price: number; qty?: string }): SquareLineItem {
  const { price, qty, ...rest } = over
  const q = qty ?? '1'
  return {
    quantity: q,
    base_price_money: money(price),
    gross_sales_money: money(Math.round(price * Number(q))),
    total_discount_money: money(0),
    ...rest,
  }
}
const order = (closed_at: string, line_items: SquareLineItem[], extra: Partial<SquareOrder> = {}): SquareOrder => ({
  id: `o-${closed_at}-${line_items.length}`,
  state: 'COMPLETED',
  closed_at,
  line_items,
  ...extra,
})

describe('aggregateOrders', () => {
  it('sums multi-line orders per product-day and converts cents to currency units', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T18:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 450, qty: '2' }), line({ name: 'Muffin', catalog_object_id: 'V2', price: 300 })]),
        order('2026-10-01T19:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 450, qty: '1' })]),
      ],
      { timezone: TZ },
    )
    expect(rows).toEqual([
      { day: '2026-10-01', product_key: 'V1', product_name: 'Latte', units: 3, price: 4.5, discount_pct: 0, promo_flag: false },
      { day: '2026-10-01', product_key: 'V2', product_name: 'Muffin', units: 1, price: 3, discount_pct: 0, promo_flag: false },
    ])
  })

  it('handles decimal quantity strings and skips unparseable or non-positive ones', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T18:00:00Z', [
          line({ name: 'Coffee beans', catalog_object_id: 'V1', price: 1200, qty: '0.5' }),
          line({ name: 'Coffee beans', catalog_object_id: 'V1', price: 1200, qty: '1.25' }),
          line({ name: 'Bad', catalog_object_id: 'V9', price: 100, qty: 'abc' }),
          line({ name: 'Zero', catalog_object_id: 'V8', price: 100, qty: '0' }),
        ]),
      ],
      { timezone: TZ },
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ product_key: 'V1', units: 1.75, price: 12 })
  })

  it('skips custom amounts, gift cards and lines without a positive base price', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T18:00:00Z', [
          line({ name: 'Custom Amount', item_type: 'CUSTOM_AMOUNT', price: 500 }),
          line({ name: 'Gift card', item_type: 'GIFT_CARD', catalog_object_id: 'G1', price: 2500 }),
          line({ name: 'Freebie', catalog_object_id: 'V7', price: 0 }),
          { name: 'No price', quantity: '1', catalog_object_id: 'V6' },
          line({ name: 'Latte', item_type: 'ITEM', catalog_object_id: 'V1', price: 450 }),
        ]),
      ],
      { timezone: TZ },
    )
    expect(rows.map((r) => r.product_key)).toEqual(['V1'])
  })

  it('uses a custom: slug when there is no catalog id, and builds names from variation_name', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T18:00:00Z', [
          line({ name: 'House Blend!', price: 1000 }),
          line({ name: 'Latte', variation_name: 'Large', catalog_object_id: 'V1', price: 500 }),
          line({ name: 'Muffin', variation_name: 'Regular', catalog_object_id: 'V2', price: 300 }),
          line({ name: 'Tea', variation_name: 'Tea', catalog_object_id: 'V3', price: 300 }),
        ]),
      ],
      { timezone: TZ },
    )
    const byKey = Object.fromEntries(rows.map((r) => [r.product_key, r.product_name]))
    expect(byKey).toEqual({ 'custom:house-blend': 'House Blend!', V1: 'Latte - Large', V2: 'Muffin', V3: 'Tea' })
  })

  it('weights the price by units when one product has two base prices on a day', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T17:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 400, qty: '3' })]),
        order('2026-10-01T20:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 500, qty: '1' })]),
      ],
      { timezone: TZ },
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ units: 4, price: 4.25 })
  })

  it('turns discounts into discount_pct and promo_flag', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T17:00:00Z', [
          { ...line({ name: 'Latte', catalog_object_id: 'V1', price: 500, qty: '2' }), total_discount_money: money(200) },
          line({ name: 'Muffin', catalog_object_id: 'V2', price: 300 }),
        ]),
        order('2026-10-01T18:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 500, qty: '2' })]),
      ],
      { timezone: TZ },
    )
    expect(rows.find((r) => r.product_key === 'V1')).toMatchObject({ units: 4, discount_pct: 0.1, promo_flag: true })
    expect(rows.find((r) => r.product_key === 'V2')).toMatchObject({ discount_pct: 0, promo_flag: false })
  })

  it('gives null discount_pct when the gross is reported as zero', () => {
    const rows = aggregateOrders(
      [order('2026-10-01T17:00:00Z', [{ name: 'X', catalog_object_id: 'V1', quantity: '1', base_price_money: money(500), gross_sales_money: money(0) }])],
      { timezone: TZ },
    )
    expect(rows[0]).toMatchObject({ discount_pct: null, promo_flag: false })
  })

  it('subtracts returns on the day of the return order, matched by catalog id or source uid', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T17:00:00Z', [
          { ...line({ name: 'Latte', catalog_object_id: 'V1', price: 500, qty: '5' }), uid: 'u1' },
          { ...line({ name: 'Custom thing', price: 700, qty: '2' }), uid: 'u2' },
        ]),
        order('2026-10-02T17:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 500, qty: '4' })], {
          returns: [{ return_line_items: [{ catalog_object_id: 'V1', quantity: '1', base_price_money: money(500) }] }],
        }),
        order('2026-10-03T17:00:00Z', [], {
          returns: [{ return_line_items: [{ source_line_item_uid: 'u2', quantity: '1', name: 'Custom thing' }] }],
        }),
      ],
      { timezone: TZ },
    )
    expect(rows.find((r) => r.day === '2026-10-01' && r.product_key === 'V1')?.units).toBe(5)
    expect(rows.find((r) => r.day === '2026-10-02' && r.product_key === 'V1')?.units).toBe(3)
    // Return-only product-day has no sale lines, so it yields no row (net units would be negative).
    expect(rows.some((r) => r.day === '2026-10-03')).toBe(false)
  })

  it('drops product-days whose net units are zero or negative', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T17:00:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 500, qty: '2' })], {
          returns: [{ return_line_items: [{ catalog_object_id: 'V1', quantity: '2' }] }],
        }),
      ],
      { timezone: TZ },
    )
    expect(rows).toEqual([])
  })

  it('puts an order closed at 03:30 UTC on the previous local day for America/Los_Angeles', () => {
    const o = order('2026-10-02T03:30:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 500 })])
    expect(aggregateOrders([o], { timezone: TZ })[0].day).toBe('2026-10-01')
    expect(aggregateOrders([o], { timezone: 'UTC' })[0].day).toBe('2026-10-02')
  })

  it('falls back to created_at when closed_at is missing and skips orders with no usable time', () => {
    const a: SquareOrder = { created_at: '2026-10-01T17:00:00Z', line_items: [line({ name: 'Latte', catalog_object_id: 'V1', price: 500 })] }
    const b: SquareOrder = { line_items: [line({ name: 'Latte', catalog_object_id: 'V1', price: 500 })] }
    expect(aggregateOrders([a, b], { timezone: TZ })).toHaveLength(1)
  })

  it('falls back to UTC for an invalid timezone', () => {
    const o = order('2026-10-02T03:30:00Z', [line({ name: 'Latte', catalog_object_id: 'V1', price: 500 })])
    expect(aggregateOrders([o], { timezone: 'Not/AZone' })[0].day).toBe('2026-10-02')
  })

  it('is deterministic: sorted by day then product_key regardless of input order', () => {
    const orders = [
      order('2026-10-02T17:00:00Z', [line({ name: 'B', catalog_object_id: 'B', price: 100 }), line({ name: 'A', catalog_object_id: 'A', price: 100 })]),
      order('2026-10-01T17:00:00Z', [line({ name: 'B', catalog_object_id: 'B', price: 100 })]),
    ]
    const rows = aggregateOrders(orders, { timezone: TZ })
    expect(rows.map((r) => `${r.day}/${r.product_key}`)).toEqual(['2026-10-01/B', '2026-10-02/A', '2026-10-02/B'])
    expect(aggregateOrders([...orders].reverse(), { timezone: TZ })).toEqual(rows)
  })

  it('rounds price to 4 decimals and units to 3', () => {
    const rows = aggregateOrders(
      [
        order('2026-10-01T17:00:00Z', [line({ name: 'X', catalog_object_id: 'V1', price: 333, qty: '1' })]),
        order('2026-10-01T18:00:00Z', [line({ name: 'X', catalog_object_id: 'V1', price: 334, qty: '2' })]),
        order('2026-10-01T19:00:00Z', [line({ name: 'X', catalog_object_id: 'V1', price: 334, qty: '0.3333' })]),
      ],
      { timezone: TZ },
    )
    expect(rows[0].price).toBe(3.337)
    expect(rows[0].units).toBe(3.333)
  })
})

describe('time helpers', () => {
  it('localDayStart inverts localDay across a DST change', () => {
    for (const d of ['2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02']) {
      const start = localDayStart(d, TZ)
      expect(localDay(start, TZ)).toBe(d)
      expect(localDay(new Date(start.getTime() - 1000), TZ)).toBe(addDays(d, -1))
    }
    expect(localDayStart('2026-10-01', TZ).toISOString()).toBe('2026-10-01T07:00:00.000Z')
    expect(localDayStart('2026-12-01', TZ).toISOString()).toBe('2026-12-01T08:00:00.000Z')
  })
})

describe('searchClosedOrders', () => {
  beforeEach(() => {
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'x')
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 's')
    vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
  })
  afterEach(() => vi.unstubAllEnvs())

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers })
  const range = { startAt: '2026-10-01T07:00:00.000Z', endAt: '2026-10-15T07:00:00.000Z' }

  it('pages by cursor, reusing the original query, and sends the expected body', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json(200, { orders: [{ id: 'a' }, { id: 'b' }], cursor: 'c1' }))
      .mockResolvedValueOnce(json(200, { orders: [{ id: 'c' }, { id: 'b' }] }))
    const out = await searchClosedOrders('sandbox', 'made-up-token', 'L1', range, { fetchFn: fetchFn as unknown as typeof fetch })
    expect(out.map((o) => o.id)).toEqual(['a', 'b', 'c'])
    expect(fetchFn).toHaveBeenCalledTimes(2)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('https://connect.squareupsandbox.com/v2/orders/search')
    expect(init.method).toBe('POST')
    const b1 = JSON.parse(init.body)
    expect(b1).toEqual({
      location_ids: ['L1'],
      query: {
        filter: {
          state_filter: { states: ['COMPLETED'] },
          date_time_filter: { closed_at: { start_at: range.startAt, end_at: range.endAt } },
        },
        sort: { sort_field: 'CLOSED_AT', sort_order: 'ASC' },
      },
      limit: 500,
      return_entries: false,
    })
    const b2 = JSON.parse(fetchFn.mock.calls[1][1].body)
    expect(b2.cursor).toBe('c1')
    expect(b2.query).toEqual(b1.query)
  })

  it('retries a 429 through the shared client', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(429, {}, { 'Retry-After': '1' })).mockResolvedValueOnce(json(200, { orders: [{ id: 'a' }] }))
    const sleep = vi.fn().mockResolvedValue(undefined)
    const out = await searchClosedOrders('sandbox', 't', 'L1', range, { fetchFn: fetchFn as unknown as typeof fetch, sleep })
    expect(out).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(1000)
  })

  it('returns an empty list when Square has no orders key', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(200, {}))
    expect(await searchClosedOrders('sandbox', 't', 'L1', range, { fetchFn: fetchFn as unknown as typeof fetch })).toEqual([])
  })

  it('stops a runaway cursor loop', async () => {
    let n = 0
    const fetchFn = vi.fn().mockImplementation(async () => json(200, { orders: [], cursor: `c${n++}` }))
    await expect(searchClosedOrders('sandbox', 't', 'L1', range, { fetchFn: fetchFn as unknown as typeof fetch })).rejects.toThrow(/pages/)
    const same = vi.fn().mockImplementation(async () => json(200, { orders: [], cursor: 'same' }))
    await expect(searchClosedOrders('sandbox', 't', 'L1', range, { fetchFn: same as unknown as typeof fetch })).rejects.toThrow(/repeating/)
  })
})
