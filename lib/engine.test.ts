import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  engineConfigured,
  estimateWithEngine,
  interval90,
  parseEngineResult,
  parseEventStudy,
  parseIdentification,
  parsePriorEstimate,
  readEvidence,
  toObservations,
  type EngineResult,
} from './engine'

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

  it('keeps the owner view as received, and leaves it out when the engine sent none', () => {
    expect('view' in parseEngineResult(reply)!).toBe(false)
    expect(parseEngineResult({ ...reply, view: { schema_version: '1' } })!.view).toEqual({ schema_version: '1' })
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
    expect(body.options).toEqual({ include_view: true })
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

const eventStudyReply = {
  value: -1.02, std_error: 0.3,
  intervals: [{ level: 0.9, lower: -1.6, upper: -0.45 }],
  n_events: 74, n_events_used: 31, displayable: true, display_reason: null, reasons: [], warnings: [],
}
const identificationReply = {
  tier: 4, tier_name: 'Before-and-after price changes',
  why: ['We measured how sales moved after 31 lasting price changes on 16 products.'],
  what_would_raise_it: ['A planned price test would give stronger evidence.'],
  caps: [], sensitivity: { headline: 'A modest hidden influence could change the picture.' },
}
const withEvidence = { ...reply, event_study: eventStudyReply, identification: identificationReply }

describe('event study and evidence rating', () => {
  const parse = (o: unknown) => parseEngineResult(o) as EngineResult

  it('parses them and still accepts an older engine reply without them', () => {
    const r = parse(withEvidence)
    expect(r.event_study?.n_events_used).toBe(31)
    expect(r.identification?.sensitivity_headline).toContain('hidden influence')
    expect(parse(reply).event_study).toBeNull()
    expect(parse(reply).identification).toBeNull()
  })

  it('drops a malformed optional block without rejecting the reply', () => {
    const r = parse({ ...withEvidence, event_study: 'nope', identification: { tier: 9, tier_name: 'x' } })
    expect(r.status).toBe('ok')
    expect(r.event_study).toBeNull()
    expect(r.identification).toBeNull()
    expect(parseIdentification({ ...identificationReply, tier: 3.5 })).toBeNull()
  })

  it('fails closed: a missing displayable flag means the number is not shown', () => {
    expect(parseEventStudy({ ...eventStudyReply, displayable: undefined })!.displayable).toBe(false)
  })

  it('shows the before-and-after number at tier 4 when displayable', () => {
    const ev = readEvidence(parse(withEvidence))
    expect(ev.measured).toMatchObject({ value: -1.02, low: -1.6, high: -0.45 })
    expect(ev.measured?.sentence).toContain('10% price rise')
    expect(ev.rating).toMatchObject({ tier: 4, name: 'Before-and-after price changes' })
  })

  it('never shows a number at tiers 6 and 7, but still explains the rating', () => {
    for (const tier of [6, 7]) {
      const ev = readEvidence(parse({ ...withEvidence, identification: { ...identificationReply, tier } }))
      expect(ev.measured).toBeNull()
      expect(ev.rating?.tier).toBe(tier)
      expect(ev.rating?.steps.length).toBeGreaterThan(0)
    }
  })

  it('shows no number when not displayable, when there is no value, or when it was not rated', () => {
    expect(readEvidence(parse({ ...withEvidence, event_study: { ...eventStudyReply, displayable: false } })).measured).toBeNull()
    expect(readEvidence(parse({ ...withEvidence, event_study: { ...eventStudyReply, value: null } })).measured).toBeNull()
    expect(readEvidence(parse({ ...reply, event_study: eventStudyReply })).measured).toBeNull()
  })

  it('passes on why a number is missing', () => {
    const noValue = { ...eventStudyReply, value: null, reasons: [{ code: 'no_usable_events', message: 'No price change had enough days around it.' }] }
    const ev = readEvidence(parse({ ...withEvidence, event_study: noValue, identification: { ...identificationReply, tier: 7 } }))
    expect(ev.measured).toBeNull()
    expect(ev.missing).toEqual(['No price change had enough days around it.'])
  })
})
