// Client for the private LAEE estimation engine (a separate Vercel project). Optional: without
// LAEE_ENGINE_URL and LAEE_API_KEY the dashboard keeps using lib/stats/elasticity.ts alone.
// The engine only ever sees product-day rows and the business's industry, country and competition
// scope -- never its name, address or coordinates.

import type { SalesRow } from './data/intake'
import { describe } from './stats/elasticity'

export type EngineInterval = { level: number; lower: number; upper: number }
export type EngineEstimate = {
  value: number
  std_error: number
  intervals: EngineInterval[]
  method: string
  identification_tier: number
  identification_note?: string
  n_obs: number
  n_products: number
}
export type EngineReason = { code: string; message: string }

export type PriorLabel = 'prior_only' | 'prior_dominated' | 'blended' | 'data_dominated'
export type Guardrails = {
  confidence_cap: string | null
  max_exploratory_step: number | null
  recommend_price_change: boolean
  propose_experiment: boolean
  used_for_price_recommendation: boolean
}
/** The estimate combined with what similar businesses show, or a benchmark with no use of this business's data. */
export type PriorEstimate = {
  value: number
  std_error: number
  intervals: EngineInterval[]
  label: PriorLabel
  is_benchmark: boolean
  own_data_share: number | null
  headline: string
  caveats: string[]
  flags: string[]
  guardrails: Guardrails
  method: string
  identification_tier: number
}
/** The shop-wide before-and-after measurement around lasting price changes. `value` is null when none could be made. */
export type EngineEventStudy = {
  value: number | null
  std_error: number | null
  intervals: EngineInterval[]
  n_events: number
  n_events_used: number
  displayable: boolean
  display_reason: string | null
  reasons: EngineReason[]
  warnings: EngineReason[]
}

/** How far the event study can be trusted: tier 1 (planned price test) to 7 (nothing measured). */
export type EngineIdentification = {
  tier: number
  tier_name: string
  why: string[]
  what_would_raise_it: string[]
  caps: string[]
  sensitivity_headline: string | null
}

export type EngineStatus = 'ok' | 'insufficient_data' | 'no_price_variation'

/** The subset of the engine's estimate response the app stores and shows. */
export type EngineResult = {
  status: EngineStatus
  reasons: EngineReason[]
  warnings: EngineReason[]
  business_estimate: EngineEstimate | null
  /** Present when the engine's prior step ran; absent on older engine versions. */
  prior_adjusted: PriorEstimate | null
  prior_only: PriorEstimate | null
  /** Added by newer engine versions; null on older ones and on stored older results. */
  event_study?: EngineEventStudy | null
  identification?: EngineIdentification | null
  /** The owner's view written by newer engine versions, stored as received. Read it with parseView (lib/view.ts). */
  view?: unknown
  products: {
    product_id: string
    status: EngineStatus
    reasons: EngineReason[]
    estimate: EngineEstimate | null
    prior_adjusted: PriorEstimate | null
  }[]
  data_summary: Record<string, unknown>
  selection_rule: string
  confidence: number | null
  confidence_status: string
  model_version: Record<string, unknown>
  computed_at: string
}

export type EngineContext = {
  business_id: string
  industry: string
  country_code: string | null
  competition_scope: string
  /** The owner's own description of their prices; improves the benchmark. Optional. */
  price_point?: string | null
}

export type EngineOutcome = { ok: true; result: EngineResult } | { ok: false; reason: string }

const STATUSES: EngineStatus[] = ['ok', 'insufficient_data', 'no_price_variation']

export function engineConfigured(): boolean {
  return Boolean(process.env.LAEE_ENGINE_URL && process.env.LAEE_API_KEY)
}

export function toObservations(rows: SalesRow[]) {
  return {
    columns: ['product_id', 'date', 'price', 'units'],
    rows: rows.map((r) => [r.product, r.observed_on, r.price, r.units]),
  }
}

function isEstimate(e: unknown): e is EngineEstimate {
  const x = e as EngineEstimate
  return !!x && Number.isFinite(x.value) && Number.isFinite(x.std_error) && Array.isArray(x.intervals)
}

const LABELS: PriorLabel[] = ['prior_only', 'prior_dominated', 'blended', 'data_dominated']
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** A malformed prior block is dropped, never the whole reply: the data-only numbers do not depend on it. */
export function parsePriorEstimate(x: unknown): PriorEstimate | null {
  const e = x as Partial<PriorEstimate> | null
  if (!e || typeof e !== 'object') return null
  if (!finite(e.value) || !finite(e.std_error) || !Array.isArray(e.intervals)) return null
  if (!LABELS.includes(e.label as PriorLabel) || typeof e.headline !== 'string') return null
  const g = e.guardrails as Partial<Guardrails> | undefined
  if (!g || typeof g.used_for_price_recommendation !== 'boolean') return null
  return {
    value: e.value,
    std_error: e.std_error,
    intervals: e.intervals.filter((i) => i && finite(i.level) && finite(i.lower) && finite(i.upper)),
    label: e.label as PriorLabel,
    is_benchmark: e.label === 'prior_only',
    own_data_share: finite(e.own_data_share) ? e.own_data_share : null,
    headline: e.headline,
    caveats: Array.isArray(e.caveats) ? e.caveats.filter((c): c is string => typeof c === 'string') : [],
    flags: Array.isArray(e.flags) ? e.flags.filter((c): c is string => typeof c === 'string') : [],
    guardrails: {
      confidence_cap: typeof g.confidence_cap === 'string' ? g.confidence_cap : null,
      max_exploratory_step: finite(g.max_exploratory_step) ? g.max_exploratory_step : null,
      recommend_price_change: g.recommend_price_change === true,
      propose_experiment: g.propose_experiment === true,
      used_for_price_recommendation: g.used_for_price_recommendation,
    },
    method: typeof e.method === 'string' ? e.method : 'unknown',
    identification_tier: finite(e.identification_tier) ? e.identification_tier : 7,
  }
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const finiteOrNull = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const stringList = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
const reasonList = (x: unknown): EngineReason[] =>
  Array.isArray(x) ? x.filter((r) => isObject(r) && typeof r.code === 'string' && typeof r.message === 'string') : []

/** A malformed optional block becomes null and never rejects the reply. A missing `displayable` means not shown. */
export function parseEventStudy(x: unknown): EngineEventStudy | null {
  if (!isObject(x)) return null
  return {
    value: finiteOrNull(x.value),
    std_error: finiteOrNull(x.std_error),
    intervals: Array.isArray(x.intervals)
      ? x.intervals.filter(
          (i): i is EngineInterval => isObject(i) && finite(i.level) && finite(i.lower) && finite(i.upper),
        )
      : [],
    n_events: finiteOrNull(x.n_events) ?? 0,
    n_events_used: finiteOrNull(x.n_events_used) ?? 0,
    displayable: x.displayable === true,
    display_reason: typeof x.display_reason === 'string' ? x.display_reason : null,
    reasons: reasonList(x.reasons),
    warnings: reasonList(x.warnings),
  }
}

export function parseIdentification(x: unknown): EngineIdentification | null {
  if (!isObject(x)) return null
  const tier = finiteOrNull(x.tier)
  if (tier === null || !Number.isInteger(tier) || tier < 1 || tier > 7 || typeof x.tier_name !== 'string') return null
  return {
    tier,
    tier_name: x.tier_name,
    why: stringList(x.why),
    what_would_raise_it: stringList(x.what_would_raise_it),
    caps: stringList(x.caps),
    sensitivity_headline: isObject(x.sensitivity) && typeof x.sensitivity.headline === 'string' ? x.sensitivity.headline : null,
  }
}

/** Keeps only fields the app relies on, and rejects a reply that does not look like the contract. */
export function parseEngineResult(body: unknown): EngineResult | null {
  const b = body as Partial<EngineResult> | null
  if (!b || !STATUSES.includes(b.status as EngineStatus)) return null
  if (b.business_estimate !== null && !isEstimate(b.business_estimate)) return null
  if (b.status === 'ok' && !b.business_estimate) return null
  const reasons = (x: unknown): EngineReason[] =>
    Array.isArray(x) ? x.filter((r) => r && typeof r.code === 'string' && typeof r.message === 'string') : []
  return {
    status: b.status as EngineStatus,
    reasons: reasons(b.reasons),
    warnings: reasons(b.warnings),
    business_estimate: b.business_estimate ?? null,
    prior_adjusted: parsePriorEstimate(b.prior_adjusted),
    prior_only: parsePriorEstimate(b.prior_only),
    event_study: parseEventStudy((body as Record<string, unknown>).event_study),
    identification: parseIdentification((body as Record<string, unknown>).identification),
    ...((body as Record<string, unknown>).view === undefined ? {} : { view: (body as Record<string, unknown>).view }),
    products: Array.isArray(b.products)
      ? b.products
          .filter((p) => p && typeof p.product_id === 'string' && STATUSES.includes(p.status))
          .map((p) => ({
            product_id: p.product_id,
            status: p.status,
            reasons: reasons(p.reasons),
            estimate: isEstimate(p.estimate) ? p.estimate : null,
            prior_adjusted: parsePriorEstimate((p as { prior_adjusted?: unknown }).prior_adjusted),
          }))
      : [],
    data_summary: (b.data_summary as Record<string, unknown>) ?? {},
    selection_rule: typeof b.selection_rule === 'string' ? b.selection_rule : 'unknown',
    confidence: typeof b.confidence === 'number' ? b.confidence : null,
    confidence_status: typeof b.confidence_status === 'string' ? b.confidence_status : 'not_calibrated',
    model_version: (b.model_version as Record<string, unknown>) ?? {},
    computed_at: typeof b.computed_at === 'string' ? b.computed_at : new Date().toISOString(),
  }
}

export async function estimateWithEngine(
  rows: SalesRow[],
  business: EngineContext,
  { timeoutMs = 50_000, fetchFn = fetch }: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): Promise<EngineOutcome> {
  const url = process.env.LAEE_ENGINE_URL
  const key = process.env.LAEE_API_KEY
  if (!url || !key) return { ok: false, reason: 'engine not configured' }
  let response: Response
  try {
    response = await fetchFn(`${url.replace(/\/+$/, '')}/api/v1/estimate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ business, observations: toObservations(rows), options: { include_view: true } }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
  } catch (e) {
    return { ok: false, reason: `engine request failed: ${(e as Error).message}` }
  }
  if (!response.ok) return { ok: false, reason: `engine returned ${response.status}` }
  const result = parseEngineResult(await response.json().catch(() => null))
  return result ? { ok: true, result } : { ok: false, reason: 'engine reply did not match the contract' }
}

export function interval90(e: EngineEstimate): EngineInterval | null {
  return e.intervals.find((i) => Math.abs(i.level - 0.9) < 1e-9) ?? e.intervals[0] ?? null
}

// ---------------------------------------------------------------------------------------------------
// The before-and-after measurement and how far to trust it. Pure, so the rules are tested without rendering.

/** Highest evidence tier (lowest number is best) at which a number may be called measured for this business. */
export const MEASURED_TIER_LIMIT = 5

export type EngineEvidence = {
  /** Only at evidence tiers 1 to 5 and when the engine marks the number displayable. */
  measured: { value: number; sentence: string; low: number | null; high: number | null } | null
  /** Present whenever the engine rated the before-and-after check, including when it gave no number. */
  rating: { tier: number; name: string; why: string[]; steps: string[]; sensitivity: string | null } | null
  /** Why a number is missing, when the engine said so. */
  missing: string[]
}

export function readEvidence(engine: EngineResult): EngineEvidence {
  const es = engine.event_study ?? null
  const id = engine.identification ?? null
  const rating = id
    ? { tier: id.tier, name: id.tier_name, why: id.why, steps: id.what_would_raise_it, sensitivity: id.sensitivity_headline }
    : null
  let measured: EngineEvidence['measured'] = null
  if (es && id && id.tier <= MEASURED_TIER_LIMIT && es.displayable && es.value !== null) {
    const iv = es.intervals.find((i) => Math.abs(i.level - 0.9) < 1e-9) ?? es.intervals[0]
    measured = { value: es.value, sentence: describe(es.value), low: iv?.lower ?? null, high: iv?.upper ?? null }
  }
  const missing = measured || !es ? [] : es.reasons.map((r) => r.message)
  return { measured, rating, missing }
}
