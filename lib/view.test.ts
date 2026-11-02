import { describe, expect, it } from 'vitest'
import { benchmarkView, breachCard, changeCard, measuredView, queuedView } from './__fixtures__/view'
import { parseView, safetyLine } from './view'

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T
/** Edit a deep copy of a fixture the way a bad engine reply might. */
const broken = (edit: (v: Record<string, any>) => void): unknown => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const v = clone(measuredView) as unknown as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  edit(v)
  return v
}

describe('parseView', () => {
  it('accepts each fixture and returns it unchanged', () => {
    for (const v of [measuredView, benchmarkView, queuedView]) expect(parseView(clone(v))).toEqual(v)
  })

  it('fills optional fields the engine may leave out', () => {
    const v = broken((x) => {
      delete x.inbox[0].facts
      delete x.inbox[0].guard
      delete x.inbox[0].bounds.notice
    })
    const parsed = parseView(v)!
    expect(parsed.inbox[0].facts).toEqual([])
    expect(parsed.inbox[0].guard).toBeNull()
    expect(parsed.inbox[0].bounds.notice).toBeNull()
  })

  it('ignores extra fields', () => {
    expect(parseView(broken((x) => { x.later = 1; x.inbox[0].extra = true }))).not.toBeNull()
  })

  it('rejects things that are not a view', () => {
    for (const x of [null, undefined, 3, 'view', [], {}, { schema_version: '1' }]) expect(parseView(x)).toBeNull()
  })

  it('rejects an unknown version or missing top-level fields', () => {
    expect(parseView(broken((x) => { x.schema_version = '2' }))).toBeNull()
    for (const key of ['summary_line', 'inbox', 'held', 'waiting', 'price_points', 'tiles', 'runway', 'benchmark_note']) {
      expect(parseView(broken((x) => { delete x[key] }))).toBeNull()
    }
  })

  it('rejects NaN, Infinity and non-numbers where numbers belong', () => {
    // JSON turns NaN into null, so build these by hand, as a decoded reply could carry them.
    expect(parseView(broken((x) => { x.inbox[0].bounds.proposed_price = NaN }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].bounds.current_price = Infinity }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].bounds.floor_price = NaN }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].profit_per_week.mid = NaN }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].bounds.current_price = '14.5' }))).toBeNull()
    expect(parseView(broken((x) => { x.tiles.on_watch = NaN }))).toBeNull()
    expect(parseView(broken((x) => { x.tiles.on_watch = -1 }))).toBeNull()
    expect(parseView(broken((x) => { x.runway.percent = 101 }))).toBeNull()
    expect(parseView(broken((x) => { x.runway.percent = NaN }))).toBeNull()
  })

  it('rejects bad enums, missing text and wrong types in nested items', () => {
    expect(parseView(broken((x) => { x.inbox[0].kind = 'maybe' }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].badge.tone = 'purple' }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].badge.evidence = 'guess' }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].primary_action = 'buy' }))).toBeNull()
    expect(parseView(broken((x) => { delete x.inbox[0].headline }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].facts = [{ id: 'a' }] }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox[0].units_per_week.kind = 'pounds' }))).toBeNull()
    expect(parseView(broken((x) => { x.inbox = {} }))).toBeNull()
    expect(parseView(broken((x) => { x.held = [null] }))).toBeNull()
    expect(parseView(broken((x) => { x.runway.steps[0].reached = 'yes' }))).toBeNull()
    expect(parseView(broken((x) => { x.runway.current = 'done' }))).toBeNull()
    expect(parseView(broken((x) => { x.price_points.title = 4 }))).toBeNull()
    expect(parseView(broken((x) => { x.benchmark_note = 4 }))).toBeNull()
  })

  it('never throws on hostile input', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => parseView(cyclic)).not.toThrow()
    expect(parseView(Object.create(null))).toBeNull()
  })
})

describe('safetyLine', () => {
  it('is null without a floor', () => {
    expect(safetyLine({ ...changeCard.bounds, floor_price: null })).toBeNull()
  })

  it('orders floor, now and try along the track, inside 0 to 100', () => {
    const line = safetyLine(changeCard.bounds)!
    expect(line.floorPct).toBeGreaterThan(0)
    expect(line.floorPct).toBeLessThan(line.currentPct)
    expect(line.currentPct).toBeLessThan(line.proposedPct)
    expect(line.proposedPct).toBeLessThan(100)
    expect([line.spanFromPct, line.spanToPct]).toEqual([line.floorPct, line.proposedPct])
  })

  it('puts the span from the suggested price up to a floor above it', () => {
    const line = safetyLine(breachCard.bounds)!
    expect(line.floorPct).toBeGreaterThan(line.proposedPct)
    expect([line.spanFromPct, line.spanToPct]).toEqual([line.proposedPct, line.floorPct])
  })

  it('copes with all three prices equal', () => {
    const line = safetyLine({ floor_price: 5, current_price: 5, proposed_price: 5, stays_above_floor: true, notice: null })!
    for (const p of [line.floorPct, line.currentPct, line.proposedPct]) expect(p).toBeCloseTo(50, 6)
  })

  it('stays clamped to 0 to 100 and never gives NaN', () => {
    const cases = [
      { floor_price: 0, current_price: 0, proposed_price: 0 },
      { floor_price: 1e-9, current_price: 1e9, proposed_price: 5 },
      { floor_price: -3, current_price: 4, proposed_price: 4.2 },
    ]
    for (const c of cases) {
      const line = safetyLine({ ...c, stays_above_floor: null, notice: null })!
      for (const p of Object.values(line)) {
        expect(Number.isFinite(p)).toBe(true)
        expect(p).toBeGreaterThanOrEqual(0)
        expect(p).toBeLessThanOrEqual(100)
      }
    }
    expect(safetyLine({ floor_price: 1, current_price: NaN, proposed_price: 2, stays_above_floor: null, notice: null })).toBeNull()
  })
})
