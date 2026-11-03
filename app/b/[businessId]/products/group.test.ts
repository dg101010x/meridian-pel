import { describe, expect, it } from 'vitest'
import { breachCard, changeCard, guardCard, holdCard, measuredView, testCard } from '@/lib/__fixtures__/view'
import type { ProductElasticity } from '@/lib/stats/elasticity'
import { evidenceFrom, findProduct, groupRows, productRows, rowsFromElasticity, rowsFromView } from './group'

const est = (over: Partial<ProductElasticity>): ProductElasticity => ({
  product: 'Tea',
  n: 40,
  distinct_prices: 5,
  price_min: 2,
  price_max: 3,
  avg_units: 10,
  revenue: 100,
  status: 'estimated',
  changes_counted: 4,
  changes_total: 5,
  elasticity: -0.5,
  ci_low: -0.8,
  ci_high: -0.2,
  r2: 0.4,
  note: 'A note.',
  ...over,
})

describe('evidenceFrom', () => {
  it('reads the counted changes out of the engine sentence', () => {
    expect(evidenceFrom(changeCard.how_sure)).toBe('5 counted price changes')
    expect(evidenceFrom('1 counted price change behind this.')).toBe('1 counted price change')
    expect(evidenceFrom('No count here.')).toBeNull()
  })
})

describe('rowsFromView / groupRows', () => {
  const rows = rowsFromView(measuredView)

  it('puts guard cards under Held steady, held cards under Leave alone and the rest under Ideas', () => {
    const by = (g: string) => rows.filter((r) => r.group === g).map((r) => r.product)
    expect(by('ideas')).toEqual(['Olive Oil', 'Coffee', 'Soap'])
    expect(by('steady')).toEqual(['Biscuits'])
    expect(by('leave')).toEqual(['Bread'])
  })

  it('keeps the card badge, headline and evidence', () => {
    const olive = rows.find((r) => r.product === 'Olive Oil')!
    expect(olive.badge).toEqual({ text: 'Measured', tone: 'green' })
    expect(olive.headline).toBe(changeCard.headline)
    expect(olive.evidence).toBe('5 counted price changes')
    expect(olive.rec).toBe(changeCard)
  })

  it('orders groups and names, and drops empty groups', () => {
    expect(groupRows(rows, '').map((g) => g.key)).toEqual(['ideas', 'steady', 'leave'])
    expect(groupRows(rows, '')[0].rows.map((r) => r.product)).toEqual(['Coffee', 'Olive Oil', 'Soap'])
    expect(groupRows(rows, 'bread').map((g) => g.key)).toEqual(['leave'])
  })

  it('filters by name, ignoring case and spaces around the query', () => {
    expect(groupRows(rows, '  OIL ').flatMap((g) => g.rows.map((r) => r.product))).toEqual(['Olive Oil'])
    expect(groupRows(rows, 'zzz')).toEqual([])
  })
})

describe('rowsFromElasticity', () => {
  it('uses the plain verdict when there is no view', () => {
    const rows = rowsFromElasticity([est({}), est({ product: 'Cake', status: 'insufficient', elasticity: null, ci_low: null, ci_high: null, changes_counted: 1 })])
    expect(rows[1]).toMatchObject({ product: 'Cake', group: 'ideas', badge: { text: 'Run a price test', tone: 'amber' }, evidence: '1 counted price change', rec: null })
    expect(rows[0].evidence).toBe('4 counted price changes')
  })

  it('has no evidence line for older results without counts', () => {
    expect(rowsFromElasticity([est({ changes_counted: undefined })])[0].evidence).toBeNull()
  })
})

describe('productRows', () => {
  it('prefers the view, falls back to estimates, and is empty with neither', () => {
    expect(productRows(measuredView, [est({})]).length).toBe(5)
    expect(productRows(null, [est({})]).map((r) => r.product)).toEqual(['Tea'])
    expect(productRows({ ...measuredView, inbox: [], held: [] }, [est({})]).map((r) => r.product)).toEqual(['Tea'])
    expect(productRows(null, null)).toEqual([])
  })
})

describe('findProduct', () => {
  it('finds a card or an estimate by name, ignoring case', () => {
    expect(findProduct('holdcard', measuredView, null)).toBeNull()
    expect(findProduct('bread', measuredView, null)?.rec).toBe(holdCard)
    expect(findProduct('SOAP', measuredView, [est({ product: 'Soap' })])).toMatchObject({ rec: breachCard, estimate: { product: 'Soap' } })
    expect(findProduct('Tea', null, [est({})])).toMatchObject({ rec: null })
    expect(findProduct('Nothing', measuredView, [est({})])).toBeNull()
  })

  it('uses the fixtures consistently', () => {
    expect([changeCard, testCard, guardCard, breachCard].every((c) => findProduct(c.product, measuredView, null)?.rec === c)).toBe(true)
  })
})
