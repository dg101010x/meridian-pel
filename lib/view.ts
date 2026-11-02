// The owner's view of one estimate, written by the engine and rendered as given: every sentence is already
// worded, every number already formatted. The app does no statistics, wording or unit math with it.
// These types mirror the engine's reply by hand; parseView rejects anything that does not match, so the
// dashboard can fall back to how it looked before.

export type Evidence = 'measured' | 'quick_read' | 'benchmark' | 'queued' | 'guard' | 'unavailable'
export type Tone = 'green' | 'amber' | 'blue' | 'grey' | 'red'
export type StepKey = 'starter' | 'learning' | 'your_shop' | 'fine_tuned'

/** A range ready to print. `label` is the text to show; `kind` says whether it is currency or units. */
export type Money = { kind: 'currency' | 'units'; low: number; mid: number; high: number; label: string }
export type Fact = { id: string; text: string }
export type Badge = { evidence: Evidence; tone: Tone; text: string }
export type Guard = { code: string; title: string; body: string; unlock_hint: string | null }
export type MarginBounds = {
  floor_price: number | null
  current_price: number
  proposed_price: number
  stays_above_floor: boolean | null
  notice: string | null
}
export type Recommendation = {
  id: string
  product: string
  kind: 'change' | 'test' | 'hold'
  badge: Badge
  headline: string
  profit_per_week: Money | null
  revenue_per_week: Money | null
  units_per_week: Money | null
  bounds: MarginBounds
  why: string
  how_sure: string
  primary_action: 'plan_change' | 'start_test' | 'none'
  primary_label: string | null
  guard: Guard | null
  facts: Fact[]
}
export type PricePoints = { badge: Badge; title: string; body: string; facts: Fact[] }
export type RunwayStep = { key: StepKey; label: string; reached: boolean }
export type Runway = { steps: RunwayStep[]; current: StepKey; percent: number; next_unlock: string }
export type Tiles = { profit_per_week: Money | null; on_watch: number; guards_active: number }
export type ViewPayload = {
  schema_version: '1'
  summary_line: string
  inbox: Recommendation[]
  held: Recommendation[]
  waiting: Guard[]
  price_points: PricePoints | null
  tiles: Tiles
  runway: Runway
  benchmark_note: string | null
}

// ---------------------------------------------------------------------------------------------------
// Validation. Strict about the fields the UI reads, tolerant of extra ones; never throws.

const EVIDENCE: readonly string[] = ['measured', 'quick_read', 'benchmark', 'queued', 'guard', 'unavailable']
const TONES: readonly string[] = ['green', 'amber', 'blue', 'grey', 'red']
const STEPS: readonly string[] = ['starter', 'learning', 'your_shop', 'fine_tuned']
const KINDS: readonly string[] = ['change', 'test', 'hold']
const ACTIONS: readonly string[] = ['plan_change', 'start_test', 'none']

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (x: unknown): x is string => typeof x === 'string'
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const count = (x: unknown): x is number => num(x) && Number.isInteger(x) && x >= 0
const oneOf = (list: readonly string[], x: unknown): boolean => str(x) && list.includes(x)
const nullable = <T>(x: unknown, ok: (v: unknown) => v is T): x is T | null => x === null || ok(x)
/** Every item must pass. */
const all = <T>(x: unknown, ok: (v: unknown) => v is T): x is T[] => Array.isArray(x) && x.every(ok)

const isMoney = (x: unknown): x is Money =>
  isObj(x) && (x.kind === 'currency' || x.kind === 'units') && num(x.low) && num(x.mid) && num(x.high) && str(x.label)
const isFact = (x: unknown): x is Fact => isObj(x) && str(x.id) && str(x.text)
const isBadge = (x: unknown): x is Badge => isObj(x) && oneOf(EVIDENCE, x.evidence) && oneOf(TONES, x.tone) && str(x.text)
const isGuard = (x: unknown): x is Guard =>
  isObj(x) && str(x.code) && str(x.title) && str(x.body) && (x.unlock_hint === undefined || nullable(x.unlock_hint, str))
const isBounds = (x: unknown): x is MarginBounds =>
  isObj(x) &&
  nullable(x.floor_price, num) &&
  num(x.current_price) &&
  num(x.proposed_price) &&
  (x.stays_above_floor === null || typeof x.stays_above_floor === 'boolean') &&
  (x.notice === undefined || nullable(x.notice, str))

function isRecommendation(x: unknown): x is Recommendation {
  return (
    isObj(x) &&
    str(x.id) &&
    str(x.product) &&
    oneOf(KINDS, x.kind) &&
    isBadge(x.badge) &&
    str(x.headline) &&
    nullable(x.profit_per_week, isMoney) &&
    nullable(x.revenue_per_week, isMoney) &&
    nullable(x.units_per_week, isMoney) &&
    isBounds(x.bounds) &&
    str(x.why) &&
    str(x.how_sure) &&
    oneOf(ACTIONS, x.primary_action) &&
    nullable(x.primary_label, str) &&
    (x.guard === undefined || nullable(x.guard, isGuard)) &&
    (x.facts === undefined || all(x.facts, isFact))
  )
}

const isPricePoints = (x: unknown): x is PricePoints =>
  isObj(x) && isBadge(x.badge) && str(x.title) && str(x.body) && (x.facts === undefined || all(x.facts, isFact))
const isStep = (x: unknown): x is RunwayStep => isObj(x) && oneOf(STEPS, x.key) && str(x.label) && typeof x.reached === 'boolean'
const isRunway = (x: unknown): x is Runway =>
  isObj(x) &&
  all(x.steps, isStep) &&
  oneOf(STEPS, x.current) &&
  count(x.percent) &&
  x.percent <= 100 &&
  str(x.next_unlock)
const isTiles = (x: unknown): x is Tiles =>
  isObj(x) && nullable(x.profit_per_week, isMoney) && count(x.on_watch) && count(x.guards_active)

/** Returns the payload when it has the expected shape, otherwise null. Optional fields are filled in. */
export function parseView(x: unknown): ViewPayload | null {
  try {
    if (!isObj(x) || x.schema_version !== '1' || !str(x.summary_line)) return null
    if (!all(x.inbox, isRecommendation) || !all(x.held, isRecommendation)) return null
    if (!all(x.waiting, isGuard)) return null
    if (!nullable(x.price_points, isPricePoints) || !isTiles(x.tiles) || !isRunway(x.runway)) return null
    if (!nullable(x.benchmark_note, str)) return null
    const rec = (r: Recommendation): Recommendation => ({
      ...r,
      guard: r.guard ? { ...r.guard, unlock_hint: r.guard.unlock_hint ?? null } : null,
      facts: r.facts ?? [],
      bounds: { ...r.bounds, notice: r.bounds.notice ?? null },
    })
    return {
      schema_version: '1',
      summary_line: x.summary_line,
      inbox: x.inbox.map(rec),
      held: x.held.map(rec),
      waiting: x.waiting.map((g) => ({ ...g, unlock_hint: g.unlock_hint ?? null })),
      price_points: x.price_points ? { ...x.price_points, facts: x.price_points.facts ?? [] } : null,
      tiles: x.tiles,
      runway: x.runway,
      benchmark_note: x.benchmark_note,
    }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------------------
// Where the three prices sit on the margin safety line. Layout only: positions on a track, 0 to 100.

export type SafetyLine = {
  floorPct: number
  currentPct: number
  proposedPct: number
  /** The stretch drawn between the floor and the proposed price. */
  spanFromPct: number
  spanToPct: number
}

const clampPct = (n: number): number => Math.min(100, Math.max(0, n))

/** Null when no floor is known (the card shows `bounds.notice` instead). The track leaves a margin at both ends. */
export function safetyLine(b: MarginBounds): SafetyLine | null {
  const { floor_price: floor, current_price: current, proposed_price: proposed } = b
  if (floor === null || ![floor, current, proposed].every(Number.isFinite)) return null
  const lo = Math.min(floor, current, proposed)
  const hi = Math.max(floor, current, proposed)
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.15
  const from = lo - pad
  const width = hi + pad - from
  const at = (v: number) => clampPct(((v - from) / width) * 100)
  const floorPct = at(floor)
  const proposedPct = at(proposed)
  return {
    floorPct,
    currentPct: at(current),
    proposedPct,
    spanFromPct: Math.min(floorPct, proposedPct),
    spanToPct: Math.max(floorPct, proposedPct),
  }
}
