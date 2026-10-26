import { describe, expect, it } from 'vitest'
import { CHANGES_NEEDED, buildHistory, explainHistory, type HistoryRow } from './price-history'

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10)
/** Daily rows from [firstDay, price] steps, ending at lastDay (inclusive). */
function steps(plan: [number, number][], lastDay: number, units = 10): HistoryRow[] {
  const rows: HistoryRow[] = []
  for (let d = 0; d <= lastDay; d++) {
    let price = plan[0][1]
    for (const [from, p] of plan) if (d >= from) price = p
    rows.push({ observed_on: day(d), price, units })
  }
  return rows
}

describe('buildHistory', () => {
  it('counts changes of 3% or more that both held for three weeks', () => {
    const h = buildHistory(steps([[0, 100], [30, 110], [60, 100], [90, 106]], 119))
    expect(h.changes).toHaveLength(3)
    expect(h.qualifying).toBe(3)
    expect(h.still_needed).toBe(0)
  })

  it('does not count a short promotion or the return from it', () => {
    const h = buildHistory(steps([[0, 100], [40, 80], [44, 100]], 100))
    expect(h.changes.map((c) => c.counts)).toEqual([false, false])
    expect(h.changes.every((c) => c.why_not === 'too_short')).toBe(true)
    expect(h.still_needed).toBe(CHANGES_NEEDED)
  })

  it('does not count moves under 3%', () => {
    const h = buildHistory(steps([[0, 100], [40, 102]], 100))
    expect(h.changes[0]).toMatchObject({ counts: false, why_not: 'too_small' })
  })

  it('does not count a change whose new price has not held three weeks yet', () => {
    const h = buildHistory(steps([[0, 100], [60, 110]], 70))
    expect(h.changes[0]).toMatchObject({ counts: false, why_not: 'too_short' })
  })

  it('treats a price that never moves as one run with nothing to compare', () => {
    const h = buildHistory(steps([[0, 240]], 90))
    expect(h.runs).toHaveLength(1)
    expect(h.changes).toHaveLength(0)
    expect(h.still_needed).toBe(3)
    expect(explainHistory(h)).toContain('nothing to compare')
  })

  it('merges repeat rows on one day and weights price by units', () => {
    const rows: HistoryRow[] = [
      { observed_on: '2026-01-01', price: 10, units: 1 },
      { observed_on: '2026-01-01', price: 20, units: 3 },
    ]
    const h = buildHistory(rows)
    expect(h.runs).toHaveLength(1)
    expect(h.runs[0].price).toBeCloseTo(17.5)
    expect(h.runs[0].units).toBe(4)
  })

  it('ignores invalid prices and handles an empty list', () => {
    expect(buildHistory([]).runs).toEqual([])
    expect(buildHistory([{ observed_on: '2026-01-01', price: 0, units: 1 }]).runs).toEqual([])
    expect(explainHistory(buildHistory([]))).toBe('There are no sales rows for this product.')
  })

  it('explains what is missing in plain words', () => {
    const h = buildHistory(steps([[0, 100], [30, 110], [60, 100]], 90))
    expect(h.qualifying).toBe(2)
    expect(explainHistory(h)).toContain('1 more change of at least 3%')
  })
})
