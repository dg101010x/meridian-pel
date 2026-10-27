import { describe, expect, it } from 'vitest'
import type { ProductElasticity } from './stats/elasticity'
import { verdictFor } from './verdict'

const base: ProductElasticity = {
  product: 'Bread',
  n: 120,
  distinct_prices: 6,
  price_min: 50,
  price_max: 56,
  avg_units: 30,
  revenue: 1000,
  status: 'estimated',
  changes_counted: 4,
  changes_total: 4,
  elasticity: -0.5,
  ci_low: -0.8,
  ci_high: -0.2,
  r2: 0.3,
  note: 'Measured from your own price changes.',
}

describe('verdictFor', () => {
  it('suggests a small trial, never a rise, when customers barely react', () => {
    const v = verdictFor(base)
    expect(v.kind).toBe('try_rise')
    expect(v.headline).toBe('Try a small rise')
    expect(v.step).toContain('5%')
  })

  it('holds when the whole range is past break-even', () => {
    expect(verdictFor({ ...base, elasticity: -1.6, ci_low: -1.9, ci_high: -1.3 }).kind).toBe('hold')
  })

  it('asks for a test when the range straddles break-even', () => {
    expect(verdictFor({ ...base, elasticity: -1, ci_low: -1.4, ci_high: -0.6 }).kind).toBe('test')
  })

  it('asks for a test on thin or uncertain evidence', () => {
    const insufficient: ProductElasticity = {
      ...base, status: 'insufficient', elasticity: null, ci_low: null, ci_high: null, note: 'The price barely changed.',
    }
    // Enough counted changes: the in-app note stands.
    expect(verdictFor(insufficient)).toMatchObject({ kind: 'test', reason: 'The price barely changed.' })
    // Too few counted changes: say what the history shows.
    expect(verdictFor({ ...insufficient, changes_counted: 1, changes_total: 6 }).reason).toBe(
      'The price moved 6 times, but only 1 lasted long enough to count. It takes 3.',
    )
    expect(verdictFor({ ...insufficient, changes_counted: 0, changes_total: 0 }).reason).toBe(
      'The price never changed, so there is nothing to compare.',
    )
    // Too few days of sales: that is the reason, whatever the changes.
    expect(verdictFor({ ...insufficient, n: 5, changes_counted: 0, changes_total: 0, note: 'Only 5 days with sales.' }).reason).toBe(
      'Only 5 days with sales.',
    )
    expect(verdictFor({ ...base, status: 'uncertain', note: 'The range includes zero.' }).kind).toBe('test')
  })

  it('downgrades a fitted slope to a test when too few price changes counted', () => {
    const v = verdictFor({ ...base, elasticity: -1.6, ci_low: -1.9, ci_high: -1.3, changes_counted: 1, changes_total: 3 })
    expect(v.kind).toBe('test')
    expect(v.reason).toContain('only 1 of 3 price changes')
  })

  it('still works on older stored results with no change counts', () => {
    const old: ProductElasticity = { ...base }
    delete old.changes_counted
    delete old.changes_total
    expect(verdictFor(old).kind).toBe('try_rise')
  })
})
