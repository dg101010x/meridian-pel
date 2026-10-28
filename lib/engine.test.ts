import { afterEach, describe, expect, it, vi } from 'vitest'
import { engineConfigured, estimateWithEngine, interval90, parseEngineResult, parsePriorEstimate, toObservations } from './engine'

const estimate = {
  value: -1.2,
  std_error: 0.3,
  intervals: [
    { level: 0.9, lower: -1.7, upper: -0.7 },
    { level: 0.95, lower: -1.8, upper: -0.6 },
  ],
  method: 'twfe_ppml',
  identification_tier: 3,
  n_obs: 400,
  n_products: 5,
}
const reply = {
  api_version: '1',
  status: 'ok',
  reasons: [],
  warnings: [{ code: 'promo_days', message: 'Some days were promotions.' }, { bad: true }],
  business_estimate: estimate,
  products: [{ product_id: 'bread', status: 'ok', reasons: [], estimate, n_days: 80, n_regular_price_changes: 3 }],
  data_summary: { n_rows: 400 },
  selection_rule: 'interim-v0',
  confidence: null,
  confidence_status: 'not_calibrated',
  model_version: { model_version: 'laee-0.1.0' },
  computed_at: '2026-10-20T00:00:00Z',
}
const context = { business_id: 'b1', industry: 'grocery', country_code: 'KE', competition_scope: 'local' }
const rows = [{ product: 'bread', observed_on: '2026-01-01', price: 50, units: 3 }]

afterEach(() => vi.unstubAllEnvs())

describe('parseEngineResult', () => {
  it('keeps the contract fields and drops malformed reasons', () => {
    const r = parseEngineResult(reply)!
    expect(r.status).toBe('ok')
    expect(r.warnings).toEqual([{ code: 'promo_days', message: 'Some days were promotions.' }])
    expect(interval90(r.business_estimate!)).toEqual({ level: 0.9, lower: -1.7, upper: -0.7 })
  })

  it('accepts an honest "not enough data" reply with no number', () => {
    const r = parseEngineResult({ ...reply, status: 'no_price_variation', business_estimate: null })
    expect(r?.business_estimate).toBeNull()
  })

  it('rejects replies that break the contract', () => {
    expect(parseEngineResult({ ...reply, status: 'great' })).toBeNull()
    expect(parseEngineResult({ ...reply, business_estimate: null })).toBeNull()
    expect(parseEngineResult({ ...reply, business_estimate: { value: 'x' } })).toBeNull()
    expect(parseEngineResult(null)).toBeNull()
  })
})

describe('estimateWithEngine', () => {
  it('is off until both env vars are set', async () => {
    vi.stubEnv('LAEE_ENGINE_URL', '')
    vi.stubEnv('LAEE_API_KEY', '')
    expect(engineConfigured()).toBe(false)
    expect(await estimateWithEngine(rows, context)).toEqual({ ok: false, reason: 'engine not configured' })
  })

  it('posts inline product-day rows with the API key and no identifying fields', async () => {
    vi.stubEnv('LAEE_ENGINE_URL', 'https://engine.example/')
    vi.stubEnv('LAEE_API_KEY', 'secret')
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(reply), { status: 200 }))
    const out = await estimateWithEngine(rows, context, { fetchFn })
    expect(out.ok).toBe(true)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://engine.example/api/v1/estimate')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret')
    const body = JSON.parse(init.body as string)
    expect(body.observations).toEqual(toObservations(rows))
    expect(Object.keys(body.business).sort()).toEqual(['business_id', 'competition_scope', 'country_code', 'industry'])
  })

  it('turns HTTP and network failures into a reason', async () => {
    vi.stubEnv('LAEE_ENGINE_URL', 'https://engine.example')
    vi.stubEnv('LAEE_API_KEY', 'secret')
    const down = vi.fn(async () => new Response('{}', { status: 503 }))
    expect(await estimateWithEngine(rows, context, { fetchFn: down })).toEqual({ ok: false, reason: 'engine returned 503' })
    const broken = vi.fn(async () => Promise.reject(new TypeError('fetch failed')))
    expect(await estimateWithEngine(rows, context, { fetchFn: broken })).toEqual({ ok: false, reason: 'engine request failed: fetch failed' })
  })
})

const prior = {
  value: -1.47,
  std_error: 0.51,
  intervals: [{ level: 0.9, lower: -2.3, upper: -0.64 }],
  label: 'blended',
  is_benchmark: false,
  own_data_share: 0.77,
  headline: 'Based 77% on your own data',
  caveats: [],
  flags: [],
  method: 'hier_posterior',
  identification_tier: 5,
  guardrails: { confidence_cap: null, max_exploratory_step: null, recommend_price_change: true, propose_experiment: false, used_for_price_recommendation: true },
}
const benchmark = {
  ...prior,
  label: 'prior_only',
  is_benchmark: true,
  own_data_share: null,
  headline: 'Starting estimate from published research; not yet measured for your business',
  method: 'prior_only',
  identification_tier: 7,
  guardrails: { confidence_cap: 'low', max_exploratory_step: 0.05, recommend_price_change: false, propose_experiment: true, used_for_price_recommendation: false },
}

describe('prior fields', () => {
  it('reads a combined estimate and a benchmark, with is_benchmark following the label', () => {
    const r = parseEngineResult({ ...reply, prior_adjusted: prior, prior_only: benchmark })!
    expect(r.prior_adjusted).toMatchObject({ label: 'blended', is_benchmark: false, own_data_share: 0.77 })
    expect(r.prior_only).toMatchObject({ label: 'prior_only', is_benchmark: true })
    expect(r.prior_only?.guardrails).toMatchObject({ max_exploratory_step: 0.05, used_for_price_recommendation: false })
  })

  it('treats a label of prior_only as a benchmark even if the flag says otherwise', () => {
    expect(parsePriorEstimate({ ...benchmark, is_benchmark: false })?.is_benchmark).toBe(true)
  })

  it('is absent on older engine replies and never breaks the data-only numbers', () => {
    const r = parseEngineResult(reply)!
    expect(r.prior_adjusted).toBeNull()
    expect(r.prior_only).toBeNull()
    expect(r.business_estimate?.value).toBe(-1.2)
  })

  it('drops a malformed prior block but keeps the rest of the reply', () => {
    const r = parseEngineResult({ ...reply, prior_adjusted: { ...prior, label: 'great' }, prior_only: { value: 'x' } })!
    expect(r.status).toBe('ok')
    expect(r.prior_adjusted).toBeNull()
    expect(r.prior_only).toBeNull()
    expect(parsePriorEstimate({ ...prior, guardrails: undefined })).toBeNull()
    expect(parsePriorEstimate({ ...prior, value: Number.NaN })).toBeNull()
  })

  it('reads per-product prior estimates', () => {
    const r = parseEngineResult({ ...reply, products: [{ ...reply.products[0], prior_adjusted: prior }] })!
    expect(r.products[0].prior_adjusted?.label).toBe('blended')
  })

  it('sends price_point when known and leaves it out when not', async () => {
    vi.stubEnv('LAEE_ENGINE_URL', 'https://engine.example')
    vi.stubEnv('LAEE_API_KEY', 'secret')
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(reply), { status: 200 }))
    await estimateWithEngine(rows, { ...context, price_point: 'budget' }, { fetchFn })
    await estimateWithEngine(rows, { ...context, price_point: undefined }, { fetchFn })
    const bodies = fetchFn.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string))
    expect(bodies[0].business.price_point).toBe('budget')
    expect('price_point' in bodies[1].business).toBe(false)
  })
})
