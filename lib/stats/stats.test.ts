import { describe, expect, it } from 'vitest'
import type { InventoryRow, SalesRow } from '../data/intake'
import { estimateElasticities, simpleOls } from './elasticity'
import { forecastDemand, weeklyTotals } from './forecast'
import { analyseInventory } from './inventory'

// Deterministic pseudo-noise so tests do not flake.
function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5)
}

function series(product: string, e: number, days = 90, noise = 0.05, seed = 1): SalesRow[] {
  const r = rng(seed)
  return Array.from({ length: days }, (_, i) => {
    const price = 10 * (1 + 0.3 * Math.sin(i * 0.9) + 0.1 * Math.cos(i * 2.3))
    const units = 100 * (price / 10) ** e * Math.exp(noise * r())
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
    return { product, observed_on: d, price: Math.round(price * 100) / 100, units }
  })
}

describe('simpleOls', () => {
  it('recovers an exact line', () => {
    const fit = simpleOls([1, 2, 3, 4], [3, 5, 7, 9])
    expect(fit?.slope).toBeCloseTo(2, 10)
    expect(fit?.r2).toBeCloseTo(1, 10)
  })
  it('returns null with no variation in x', () => {
    expect(simpleOls([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull()
  })
})

describe('estimateElasticities', () => {
  it('recovers a known elasticity inside its own range', () => {
    const res = estimateElasticities(series('Tea', -1.5))
    const tea = res.products[0]
    expect(tea.status).toBe('estimated')
    expect(tea.elasticity).toBeCloseTo(-1.5, 1)
    expect(tea.ci_low as number).toBeLessThan(-1.5)
    expect(tea.ci_high as number).toBeGreaterThan(-1.5)
  })

  it('refuses a product whose price never moved', () => {
    const flat = series('Salt', -1).map((r) => ({ ...r, price: 5 }))
    const p = estimateElasticities(flat).products[0]
    expect(p.status).toBe('insufficient')
    expect(p.elasticity).toBeNull()
  })

  it('refuses a product with too few days', () => {
    expect(estimateElasticities(series('New', -1, 8)).products[0].status).toBe('insufficient')
  })

  it('flags a positive slope as uncertain', () => {
    const p = estimateElasticities(series('Odd', 0.8)).products[0]
    expect(p.status).toBe('uncertain')
  })

  it('flags a range that includes zero', () => {
    const p = estimateElasticities(series('Flat', 0, 60, 0.6, 7)).products[0]
    expect(p.status).toBe('uncertain')
  })

  it('pools products and recovers a shared elasticity', () => {
    const rows = [-1, -1.2, -0.8, -1.4].flatMap((e, i) => series(`P${i}`, e, 90, 0.05, i + 3).map((r) => ({ ...r, units: r.units * (i + 1) })))
    const res = estimateElasticities(rows)
    expect(res.pooled?.products).toBe(4)
    expect(res.pooled?.elasticity).toBeCloseTo(-1.1, 1)
  })

  it('counts and skips zero-unit days', () => {
    const rows = series('Tea', -1.5)
    rows[3] = { ...rows[3], units: 0 }
    expect(estimateElasticities(rows).zero_unit_rows_skipped).toBe(1)
  })

  it('treats product names case-insensitively', () => {
    const rows = series('tea', -1, 40).concat(series('TEA', -1, 40, 0.05, 2).map((r, i) => ({ ...r, observed_on: new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10) })))
    expect(estimateElasticities(rows).products).toHaveLength(1)
  })
})

describe('forecastDemand', () => {
  const flatWeeks = (weeks: number, perDay: number) =>
    Array.from({ length: weeks * 7 }, (_, i) => ({ observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), units: perDay }))

  it('buckets into 7-day weeks ending at the last date', () => {
    expect(weeklyTotals(flatWeeks(3, 2))).toEqual([14, 14, 14])
  })
  it('projects flat sales and a zero-width-ish range', () => {
    const f = forecastDemand(flatWeeks(10, 10))
    expect(f.status).toBe('ok')
    if (f.status === 'ok') {
      expect(f.units).toBeGreaterThan(290)
      expect(f.units).toBeLessThan(310)
      expect(f.high - f.low).toBeLessThan(5)
    }
  })
  it('follows a rising trend but damps it', () => {
    const rows = Array.from({ length: 70 }, (_, i) => ({ observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), units: 10 + i * 0.2 }))
    const f = forecastDemand(rows)
    expect(f.status === 'ok' && f.trend_per_week).toBeGreaterThan(0)
    // Undamped, the next 30 days would average above ~25/day; damping keeps it lower.
    if (f.status === 'ok') expect(f.units / 30).toBeLessThan(25)
  })
  it('says so when there is too little history', () => {
    const f = forecastDemand(flatWeeks(3, 5))
    expect(f.status).toBe('insufficient')
  })
  it('never forecasts negative demand', () => {
    const rows = Array.from({ length: 70 }, (_, i) => ({ observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), units: Math.max(0, 50 - i) }))
    const f = forecastDemand(rows)
    if (f.status === 'ok') expect(f.low).toBeGreaterThanOrEqual(0)
  })
})

describe('analyseInventory', () => {
  const sales = Array.from({ length: 28 }, (_, i) => ({
    product: 'Tea', observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), price: 2, units: 10,
  }))
  const row = (product: string, stock: number, reorder: number | null = null): InventoryRow => ({ product, observed_on: '2026-01-28', stock_on_hand: stock, reorder_point: reorder })

  it('flags by days of cover, reorder point and zero stock', () => {
    const r = analyseInventory([row('Tea', 40), row('tea', 5000), row('Salt', 0), row('Jam', 4, 5)], sales)
    const by = Object.fromEntries(r.items.map((i) => [i.product.toLowerCase(), i]))
    expect(by.tea.stock_on_hand).toBe(5000) // later-or-equal duplicate wins
    expect(by.tea.flag).toBe('overstock')
    expect(by.salt.flag).toBe('out_of_stock')
    expect(by.jam.flag).toBe('reorder')
  })
  it('flags low cover from the sales rate', () => {
    const r = analyseInventory([row('Tea', 40)], sales) // 10/day -> 4 days
    expect(r.items[0].days_of_cover).toBe(4)
    expect(r.items[0].flag).toBe('low')
  })
  it('marks products without sales or reorder point as unknown', () => {
    expect(analyseInventory([row('Ghost', 10)], sales).items[0].flag).toBe('unknown')
  })
})

describe('review regressions', () => {
  it('measures products priced in fractions of a cent', () => {
    const rows = Array.from({ length: 80 }, (_, i) => {
      const price = 0.05 * (1 + 0.3 * Math.sin(i * 0.9))
      return { product: 'OJ per oz', observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), price, units: 1000 * (price / 0.05) ** -1.5 }
    })
    const p = estimateElasticities(rows).products[0]
    expect(p.status).toBe('estimated')
    expect(p.elasticity).toBeCloseTo(-1.5, 1)
  })
})
