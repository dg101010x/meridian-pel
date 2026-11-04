import { describe, expect, it } from 'vitest'
import { normalizeSales, parseCsv, guessMapping } from '../data/intake'
import { aggregateLines, mergeWindow } from './aggregate'
import type { SaleLine } from './types'

const line = (o: Partial<SaleLine>): SaleLine => ({
  externalItemId: 'i1',
  externalVariationId: 'v1',
  name: 'Latte',
  date: '2026-10-01',
  quantity: 1,
  unitPriceCharged: 4,
  listPrice: 4,
  discounted: false,
  refunded: false,
  ...o,
})

describe('aggregateLines', () => {
  it('equals the CSV path on the same undiscounted data', () => {
    const lines = [
      line({ quantity: 2 }),
      line({ quantity: 3 }),
      line({ name: 'latte', date: '2026-10-02', quantity: 1, listPrice: 4.5, unitPriceCharged: 4.5 }),
      line({ name: 'Muffin', quantity: 4, listPrice: 3, unitPriceCharged: 3 }),
    ]
    const csv = ['product,date,price,units', ...lines.map((l) => `${l.name},${l.date},${l.listPrice},${l.quantity}`)].join('\n')
    const table = parseCsv(csv)
    const fromCsv = normalizeSales(table, guessMapping('sales', table.headers)).rows
    const fromTill = aggregateLines(lines).rows.map(({ product, observed_on, price, units }) => ({ product, observed_on, price, units }))
    const key = (r: { product: string; observed_on: string }) => `${r.product.toLowerCase()}|${r.observed_on}`
    expect([...fromTill].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...fromCsv].sort((a, b) => key(a).localeCompare(key(b))))
  })

  it('uses the posted price, not revenue per unit, and records the discount', () => {
    const { rows } = aggregateLines([line({ quantity: 2 }), line({ quantity: 2, unitPriceCharged: 3, discounted: true })])
    expect(rows).toEqual([{ product: 'Latte', observed_on: '2026-10-01', price: 4, units: 4, promo_flag: true, discount_pct: 0.125 }])
  })

  it('never counts returned lines as units', () => {
    const { rows, report } = aggregateLines([line({ quantity: 3 }), line({ quantity: 2, refunded: true })])
    expect(rows[0].units).toBe(3)
    expect(report.rejections[0].reason).toMatch(/returned/)
  })

  it('drops lines with no posted price', () => {
    expect(aggregateLines([line({ listPrice: 0 })]).rows).toEqual([])
  })

  it('keeps the most recent product-days within the limit', () => {
    const lines = ['2026-10-01', '2026-10-02', '2026-10-03'].map((date) => line({ date }))
    const { rows, report } = aggregateLines(lines, 2)
    expect(rows.map((r) => r.observed_on)).toEqual(['2026-10-02', '2026-10-03'])
    expect(report.rejections.some((r) => r.reason.includes('limit'))).toBe(true)
  })
})

describe('mergeWindow', () => {
  it('replaces only the days in the window', () => {
    const old = [
      { observed_on: '2026-10-01', v: 'old' },
      { observed_on: '2026-10-02', v: 'old' },
    ]
    const fresh = [{ observed_on: '2026-10-02', v: 'new' }, { observed_on: '2026-10-03', v: 'new' }]
    expect(mergeWindow(old, fresh, '2026-10-02', '2026-10-03')).toEqual([
      { observed_on: '2026-10-01', v: 'old' },
      ...fresh,
    ])
  })
})
