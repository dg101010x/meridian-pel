import { describe, expect, it } from 'vitest'
import { buildFacts, generateDataInsight, validateData, type DataResults } from './data'
import type { ElasticityResult } from '../stats/elasticity'

const elasticity: ElasticityResult = {
  products: [
    { product: 'Tea', n: 80, distinct_prices: 30, price_min: 1, price_max: 3, avg_units: 10, revenue: 900, status: 'estimated', elasticity: -1.52, ci_low: -1.8, ci_high: -1.24, r2: 0.6, note: '' },
    { product: 'Salt', n: 5, distinct_prices: 1, price_min: 1, price_max: 1, avg_units: 3, revenue: 20, status: 'insufficient', elasticity: null, ci_low: null, ci_high: null, r2: null, note: '' },
  ],
  pooled: { products: 1, n: 80, elasticity: -1.52, ci_low: -1.8, ci_high: -1.24 },
  zero_unit_rows_skipped: 0,
  caveat: '',
}
const results: DataResults = {
  elasticity,
  forecast: { status: 'ok', units: 1200, low: 1000, high: 1400, horizon_days: 30, weeks_used: 12, trend_per_week: 2, recent_weekly_avg: 280 },
  inventory: null,
}
const facts = buildFacts(results)

describe('buildFacts', () => {
  it('states only computed numbers and counts coverage', () => {
    const text = facts.map((f) => f.text).join('\n')
    expect(text).toContain('-1.52')
    expect(text).toContain('1200')
    expect(text).toContain('1 products have a measured elasticity, 0 are uncertain and 1 do not')
  })
})

describe('validateData', () => {
  it('accepts a reply built from the facts', () => {
    const v = validateData('Tea has an elasticity of -1.52, so a 10% price rise goes with about 15.2% fewer units. Expect about 1200 units over the next 30 days.', facts)
    expect(v.ok).toBe(false) // 15.2 is a derived figure the facts do not contain
    const ok = validateData('Tea has an elasticity of -1.52, within a range of -1.8 to -1.24. Expect about 1,200 units over the next 30 days.', facts)
    expect(ok.ok).toBe(true)
  })
  it('rejects invented numbers', () => {
    const v = validateData('Tea elasticity is -1.52 and you will sell 5000 units.', facts)
    expect(v).toEqual({ ok: false, reason: expect.stringContaining('5000') })
  })
  it('rejects causal promises', () => {
    const v = validateData('Raising the tea price will cause fewer sales.', facts)
    expect(v.ok).toBe(false)
  })
})

describe('generateDataInsight', () => {
  it('uses a valid model reply', async () => {
    const r = await generateDataInsight(results, async () => ({ text: 'Tea has an elasticity of -1.52. Expect about 1200 units in the next 30 days.', model: 'm' }))
    expect(r.source).toBe('model')
    expect(r.grounding.fact_ids).toContain('forecast')
  })
  it('falls back to the template when the reply invents a number', async () => {
    const r = await generateDataInsight(results, async () => ({ text: 'Sales will reach 9999 units.', model: 'm' }))
    expect(r.source).toBe('template')
    expect(r.grounding.fallback_reason).toContain('9999')
  })
  it('falls back when the model is unavailable', async () => {
    const r = await generateDataInsight(results, async () => {
      throw new Error('HF_TOKEN is not set')
    })
    expect(r.source).toBe('template')
    expect(r.points.join(' ')).toContain('-1.52')
  })
})
