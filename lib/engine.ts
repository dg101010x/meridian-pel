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

/** A benchmark-or-blend from the engine's prior step. `is_benchmark` means it was not measured for this business. */
export type EnginePrior = {
  value: number
  std_error: number
  intervals: EngineInterval[]
  label: 'prior_only' | 'prior_dominated' | 'blended' | 'data_dominated'
  is_benchmark: boolean
  own_data_share: number
  headline: string
  caveats: string[]
  flags: string[]
  used_for_price_recommendation: boolean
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
  /** Added by newer engine versions; null or missing on older stored results. */
  prior_adjusted?: EnginePrior | null
  prior_only?: EnginePrior | null
  event_study?: EngineEventStudy | null
  identification?: EngineIdentification | null
  products: { product_id: string; status: EngineStatus; reasons: EngineReason[]; estimate: EngineEstimate | null }[]
  data_summary: Record<string, unknown>
  selection_rule: string
  confidence: number | null
  confidence_status: string
  model_version: Record<string, unknown>
  computed_at: string
}

export type EngineContext = { business_id: string; industry: string; country_code: string | null; competition_scope: string }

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

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const finiteOrNull = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
const intervals = (x: unknown): EngineInterval[] =>
  Array.isArray(x)
    ? x.filter(
        (i): i is EngineInterval =>
          isObject(i) && Number.isFinite(i.level) && Number.isFinite(i.lower) && Number.isFinite(i.upper),
      )
    : []
const reasonList = (x: unknown): EngineReason[] =>
  Array.isArray(x) ? x.filter((r) => isObject(r) && typeof r.code === 'string' && typeof r.message === 'string') : []

const PRIOR_LABELS = ['prior_only', 'prior_dominated', 'blended', 'data_dominated']

/** Newer fields are optional: anything malformed becomes null and never rejects the whole reply. */
export function parsePrior(x: unknown): EnginePrior | null {
  if (!isObject(x)) return null
  const value = finiteOrNull(x.value)
  const std = finiteOrNull(x.std_error)
  if (value === null || std === null || !PRIOR_LABELS.includes(x.label as string)) return null
  const guardrails = isObject(x.guardrails) ? x.guardrails : {}
  return {
    value,
    std_error: std,
    intervals: intervals(x.intervals),
    label: x.label as EnginePrior['label'],
    is_benchmark: x.is_benchmark === true || x.label === 'prior_only',
    own_data_share: finiteOrNull(x.own_data_share) ?? 0,
    headline: typeof x.headline === 'string' ? x.headline : '',
    caveats: strings(x.caveats),
    flags: strings(x.flags),
    // Fail closed: only an explicit true allows a price recommendation to rest on it.
    used_for_price_recommendation: guardrails.used_for_price_recommendation === true && x.label !== 'prior_only',
  }
}

export function parseEventStudy(x: unknown): EngineEventStudy | null {
  if (!isObject(x)) return null
  return {
    value: finiteOrNull(x.value),
    std_error: finiteOrNull(x.std_error),
    intervals: intervals(x.intervals),
    n_events: finiteOrNull(x.n_events) ?? 0,
    n_events_used: finiteOrNull(x.n_events_used) ?? 0,
    // Fail closed: a missing flag means the number is not shown.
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
  const sensitivity = isObject(x.sensitivity) && typeof x.sensitivity.headline === 'string' ? x.sensitivity.headline : null
  return {
    tier,
    tier_name: x.tier_name,
    why: strings(x.why),
    what_would_raise_it: strings(x.what_would_raise_it),
    caps: strings(x.caps),
    sensitivity_headline: sensitivity,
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
    prior_adjusted: parsePrior((body as Record<string, unknown>).prior_adjusted),
    prior_only: parsePrior((body as Record<string, unknown>).prior_only),
    event_study: parseEventStudy((body as Record<string, unknown>).event_study),
    identification: parseIdentification((body as Record<string, unknown>).identification),
    products: Array.isArray(b.products)
      ? b.products
          .filter((p) => p && typeof p.product_id === 'string' && STATUSES.includes(p.status))
          .map((p) => ({ product_id: p.product_id, status: p.status, reasons: reasons(p.reasons), estimate: isEstimate(p.estimate) ? p.estimate : null }))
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
      body: JSON.stringify({ business, observations: toObservations(rows), options: {} }),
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
// What an owner may be shown. Pure, so the rules are tested without rendering anything.

type Range = { low: number | null; high: number | null }

export type EngineReading = {
  /** The before-and-after number. Only present at evidence tiers 1 to 5 and when the engine marks it displayable. */
  measured: ({ value: number; sentence: string } & Range) | null
  /** Strength of evidence behind the before-and-after check; present whenever the engine rated it. */
  rating: { tier: number; name: string; why: string[]; steps: string[]; sensitivity: string | null } | null
  /** The engine's first-pass estimate. Not a controlled test, so it is always labelled as interim. */
  interim: ({ value: number; products: number } & Range) | null
  /** Published-research benchmark, or a blend of it with the shop's data. A benchmark is never the shop's own result. */
  prior: ({ value: number; kind: 'benchmark' | 'blend'; headline: string; caveats: string[]; usableForPricing: boolean } & Range) | null
  notes: string[]
}

function range(intervals: EngineInterval[]): Range {
  const iv = intervals.find((i) => Math.abs(i.level - 0.9) < 1e-9) ?? intervals[0]
  return iv ? { low: iv.lower, high: iv.upper } : { low: null, high: null }
}

/** Highest evidence tier (lowest number is best) at which a number may be called measured for this business. */
export const MEASURED_TIER_LIMIT = 5

export function readEngine(engine: EngineResult): EngineReading {
  const es = engine.event_study ?? null
  const id = engine.identification ?? null

  const rating = id ? { tier: id.tier, name: id.tier_name, why: id.why, steps: id.what_would_raise_it, sensitivity: id.sensitivity_headline } : null

  const measured =
    es && id && id.tier <= MEASURED_TIER_LIMIT && es.displayable && es.value !== null
      ? { value: es.value, sentence: describe(es.value), ...range(es.intervals) }
      : null

  const e = engine.business_estimate
  const interim = engine.status === 'ok' && e ? { value: e.value, products: e.n_products, ...range(e.intervals) } : null

  const p = engine.prior_only ?? engine.prior_adjusted ?? null
  const prior = p
    ? {
        value: p.value,
        kind: p.is_benchmark ? ('benchmark' as const) : ('blend' as const),
        headline: p.headline,
        caveats: p.caveats,
        usableForPricing: p.used_for_price_recommendation,
        ...range(p.intervals),
      }
    : null

  const notes = [...engine.reasons, ...engine.warnings, ...(es && !measured ? es.reasons : [])]
  const seen = new Set<string>()
  const unique = notes.filter((n) => !seen.has(n.code) && seen.add(n.code)).map((n) => n.message)
  return { measured, rating, interim, prior, notes: unique.slice(0, 3) }
}
