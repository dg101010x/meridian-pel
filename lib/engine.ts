// Client for the private LAEE estimation engine (a separate Vercel project). Optional: without
// LAEE_ENGINE_URL and LAEE_API_KEY the dashboard keeps using lib/stats/elasticity.ts alone.
// The engine only ever sees product-day rows and the business's industry, country and competition
// scope -- never its name, address or coordinates.

import type { SalesRow } from './data/intake'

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
export type EngineStatus = 'ok' | 'insufficient_data' | 'no_price_variation'

/** The subset of the engine's estimate response the app stores and shows. */
export type EngineResult = {
  status: EngineStatus
  reasons: EngineReason[]
  warnings: EngineReason[]
  business_estimate: EngineEstimate | null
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
