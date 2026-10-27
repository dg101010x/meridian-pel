import { describe, expect, it } from 'vitest'
import { DEMO_DAYS, demoSalesRows } from './demo'
import { estimateElasticities } from './stats/elasticity'
import { verdictFor } from './verdict'

describe('demo shop', () => {
  const rows = demoSalesRows()
  const result = estimateElasticities(rows)
  const verdicts = Object.fromEntries(result.products.map((p) => [p.product, verdictFor(p)]))

  it('is identical on every call', () => {
    expect(demoSalesRows()).toEqual(rows)
  })

  it('has a row per product per day with valid values', () => {
    expect(rows).toHaveLength(6 * DEMO_DAYS)
    expect(rows.every((r) => r.price > 0 && r.units >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.observed_on))).toBe(true)
  })

  it('shows each outcome: a trial, a hold, and products that need a test', () => {
    expect(verdicts['Bread loaf'].kind).toBe('try_rise')
    expect(verdicts['Iced coffee'].kind).toBe('hold')
    for (const name of ['Cooking oil 1L', 'Rice 2kg', 'Phone credit', 'Eggs (tray)']) expect(verdicts[name].kind).toBe('test')
  })

  it('counts the right number of price changes', () => {
    const counted = Object.fromEntries(result.products.map((p) => [p.product, p.changes_counted]))
    expect(counted).toMatchObject({ 'Bread loaf': 4, 'Iced coffee': 4, 'Cooking oil 1L': 2, 'Rice 2kg': 0, 'Phone credit': 0, 'Eggs (tray)': 0 })
  })
})
