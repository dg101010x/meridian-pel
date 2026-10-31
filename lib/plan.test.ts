import { describe as suite, expect, it } from 'vitest'
import { QUESTIONS, answer, classify, money, perWeek, planFacts, planFor, recentLevel, type Plan } from './plan'
import type { ProductElasticity } from './stats/elasticity'
import type { HistoryRow } from './stats/price-history'

const product = (over: Partial<ProductElasticity> = {}): ProductElasticity => ({
  product: 'Eggs', n: 260, distinct_prices: 14, price_min: 8, price_max: 10, avg_units: 20, revenue: 40000,
  status: 'estimated', elasticity: -0.5, ci_low: -0.8, ci_high: -0.2, r2: 0.4, note: 'Measured from your own price changes.',
  changes_counted: 4, changes_total: 6, ...over,
})

/** 60 days at 10.00 selling 10 a day. */
const flat = (price = 10, units = 10, days = 60): HistoryRow[] =>
  Array.from({ length: days }, (_, i) => ({ observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), price, units }))

const numbers = (s: string) => (s.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? [])

suite('recentLevel', () => {
  it('reads the price from the last two weeks and sales from the last four', () => {
    const rows = [...flat(8, 10, 40), ...flat(10, 20, 28).map((r, i) => ({ ...r, observed_on: new Date(Date.UTC(2026, 1, 10 + i)).toISOString().slice(0, 10) }))]
    const now = recentLevel(rows)!
    expect(now.price).toBeCloseTo(10, 6)
    expect(now.weekly_units).toBeCloseTo(140, 6) // 20 a day over the last 28 days
  })

  it('weights price by units and copes with a short history', () => {
    const rows: HistoryRow[] = [
      { observed_on: '2026-03-01', price: 10, units: 30 },
      { observed_on: '2026-03-02', price: 20, units: 10 },
    ]
    const now = recentLevel(rows)!
    expect(now.price).toBeCloseTo(12.5, 6)
    expect(now.weekly_units).toBeCloseTo(140, 6) // 40 units over a 2-day span, per week
  })

  it('ignores unusable rows and returns null when none are left', () => {
    expect(recentLevel([])).toBeNull()
    expect(recentLevel([{ observed_on: '2026-03-01', price: 0, units: 5 }, { observed_on: 'junk', price: 5, units: 5 }])).toBeNull()
  })
})

suite('planFor', () => {
  it('suggests a small trial when a rise looks safe, with a range for sales', () => {
    const plan = planFor(product(), flat())
    expect(plan.action).toBe('try')
    expect(plan.trial!.price).toBeCloseTo(10.5, 6)
    expect(plan.trial!.pct).toBe(5)
    expect(plan.now!.weekly_units).toBeCloseTo(70, 6)
    expect(plan.units!.mid).toBeCloseTo(70 * 1.05 ** -0.5, 6)
    expect(plan.units!.low).toBeLessThan(plan.units!.mid)
    expect(plan.units!.high).toBeGreaterThan(plan.units!.mid)
  })

  it('keeps the price when a rise would lose money, and says no figure for sales', () => {
    const plan = planFor(product({ elasticity: -2.4, ci_low: -3, ci_high: -1.8 }), flat())
    expect(plan.action).toBe('keep')
    expect(plan.trial).toBeNull()
    expect(plan.units).toBeNull()
  })

  it('frames weak evidence as a test, never as a price to charge', () => {
    const plan = planFor(product({ changes_counted: 0, changes_total: 13 }), flat())
    expect(plan.action).toBe('test')
    expect(plan.verdict.kind).toBe('test')
    expect(answer('why_price', plan)).toContain('a way to find out')
  })

  it('has no sales figure when the product could not be measured', () => {
    const plan = planFor(product({ status: 'insufficient', elasticity: null, ci_low: null, ci_high: null }), flat())
    expect(plan.action).toBe('test')
    expect(plan.units).toBeNull()
    expect(answer('how_many', plan)).toContain('not clear enough')
  })

  it('still answers without any recent rows', () => {
    const plan = planFor(product(), [])
    expect(plan.now).toBeNull()
    expect(plan.trial).toBeNull()
    for (const q of QUESTIONS) expect(answer(q.id, plan).length).toBeGreaterThan(10)
  })
})

suite('answers never invent a number', () => {
  const cases: [string, Plan][] = [
    ['try', planFor(product(), flat())],
    ['keep', planFor(product({ elasticity: -2.4, ci_low: -3, ci_high: -1.8 }), flat())],
    ['test weak', planFor(product({ changes_counted: 0, changes_total: 13 }), flat())],
    ['test unmeasured', planFor(product({ status: 'insufficient', elasticity: null, ci_low: null, ci_high: null, changes_counted: 1, changes_total: 8 }), flat())],
    ['test uncertain', planFor(product({ status: 'uncertain', ci_low: -1.6, ci_high: 0.4, elasticity: -0.6 }), flat())],
    ['no rows', planFor(product(), [])],
    ['small prices', planFor(product(), flat(0.0005, 400))],
  ]
  for (const [name, plan] of cases) {
    it(`${name}: every number is in the plan's facts`, () => {
      const allowed = new Set(planFacts(plan).flatMap((f) => numbers(f.text)))
      for (const q of QUESTIONS) {
        const invented = numbers(answer(q.id, plan)).filter((n) => !allowed.has(n))
        expect(invented, `${q.id}: ${answer(q.id, plan)}`).toEqual([])
      }
    })
  }

  it('never promises a result', () => {
    for (const [, plan] of cases) for (const q of QUESTIONS) expect(answer(q.id, plan)).not.toMatch(/\b(will|guarantee)\b/i)
  })
})

suite('classify and formatting', () => {
  it('maps plain questions to the four answers', () => {
    expect(classify('why should I charge more?')).toBe('why_price')
    expect(classify('how many would I sell')).toBe('how_many')
    expect(classify('are you sure about this?')).toBe('how_sure')
    expect(classify('what should I do first')).toBe('next_step')
    expect(classify('tell me a joke')).toBeNull()
    expect(classify('   ')).toBeNull()
  })

  it('formats prices and weekly sales', () => {
    expect(money(10.5)).toBe('10.50')
    expect(money(1234.4)).toBe('1,234')
    expect(money(0.00052)).toBe('0.00052')
    expect(perWeek(70.04)).toBe('70')
    expect(perWeek(3.46)).toBe('3.5')
  })
})
