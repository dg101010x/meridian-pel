import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  engineConfigured,
  estimateWithEngine,
  interval90,
  parseEngineResult,
  parseEventStudy,
  parseIdentification,
  parsePrior,
  readEngine,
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

const priorReply = {
  value: -1.47, std_error: 0.51,
  intervals: [{ level: 0.9, lower: -2.3, upper: -0.64 }],
  label: 'blended', is_benchmark: false, own_data_share: 0.77, headline: 'Based 77% on your own data',
  caveats: [], flags: [],
  guardrails: { used_for_price_recommendation: true },
}
const benchmarkReply = { ...priorReply, label: 'prior_only', is_benchmark: true, own_data_share: 0, value: -1.8,
  headline: 'Starting estimate from published price-sensitivity research for this industry; not yet measured for your business',
  guardrails: { used_for_price_recommendation: false } }
const eventStudyReply = {
  method: 'event_study_ppml', value: -1.02, std_error: 0.3,
  intervals: [{ level: 0.9, lower: -1.6, upper: -0.45 }],
  n_events: 74, n_events_used: 31, displayable: true, display_reason: null, reasons: [], warnings: [],
}
const identificationReply = {
  tier: 4, tier_name: 'Before-and-after price changes',
  why: ['We measured how sales moved after 31 lasting price changes on 16 products.'],
  what_would_raise_it: ['A planned price test would give stronger evidence.'],
  caps: [], sensitivity: { headline: 'A modest hidden influence could change the picture.' },
}
const full = { ...reply, prior_adjusted: priorReply, event_study: eventStudyReply, identification: identificationReply }

describe('newer engine fields', () => {
  it('parses them and keeps the old contract', () => {
    const r = parseEngineResult(full)!
    expect(r.business_estimate?.value).toBe(-1.2)
    expect(r.prior_adjusted?.label).toBe('blended')
    expect(r.event_study?.n_events_used).toBe(31)
    expect(r.identification?.sensitivity_headline).toContain('hidden influence')
  })

  it('still accepts a reply from an older engine without them', () => {
    const r = parseEngineResult(reply)!
    expect(r.prior_adjusted).toBeNull()
    expect(r.event_study).toBeNull()
    expect(r.identification).toBeNull()
  })

  it('drops a malformed optional field without rejecting the reply', () => {
    const r = parseEngineResult({ ...full, prior_adjusted: { value: 'x' }, event_study: 'nope', identification: { tier: 9, tier_name: 'x' } })!
    expect(r.status).toBe('ok')
    expect(r.prior_adjusted).toBeNull()
    expect(r.event_study).toBeNull()
    expect(r.identification).toBeNull()
  })

  it('fails closed on the flags that gate what is shown', () => {
    expect(parseEventStudy({ ...eventStudyReply, displayable: undefined })!.displayable).toBe(false)
    expect(parsePrior({ ...priorReply, guardrails: {} })!.used_for_price_recommendation).toBe(false)
    // A benchmark can never carry a price recommendation, whatever the guardrail says.
    expect(parsePrior({ ...benchmarkReply, guardrails: { used_for_price_recommendation: true } })!.used_for_price_recommendation).toBe(false)
    expect(parsePrior({ ...priorReply, label: 'unknown' })).toBeNull()
  })

  it('drops non-finite numbers and malformed intervals', () => {
    const es = parseEventStudy({ ...eventStudyReply, value: null, std_error: null, intervals: [{ level: 0.9, lower: null, upper: 1 }, { level: 0.95, lower: -2, upper: 0 }] })!
    expect(es.value).toBeNull()
    expect(es.intervals).toEqual([{ level: 0.95, lower: -2, upper: 0 }])
    expect(parseIdentification({ ...identificationReply, tier: 3.5 })).toBeNull()
  })
})

describe('readEngine: what an owner may be shown', () => {
  const parse = (o: unknown) => parseEngineResult(o) as EngineResult

  it('shows the before-and-after number at tier 4 when it is displayable', () => {
    const r = readEngine(parse(full))
    expect(r.measured?.value).toBe(-1.02)
    expect(r.measured?.sentence).toContain('10% price rise')
    expect(r.measured).toMatchObject({ low: -1.6, high: -0.45 })
    expect(r.rating).toMatchObject({ tier: 4, name: 'Before-and-after price changes' })
  })

  it('never shows a number at tiers 6 and 7, but still explains the rating', () => {
    for (const tier of [6, 7]) {
      const r = readEngine(parse({ ...full, identification: { ...identificationReply, tier } }))
      expect(r.measured).toBeNull()
      expect(r.rating?.tier).toBe(tier)
      expect(r.rating?.steps.length).toBeGreaterThan(0)
    }
  })

  it('shows no number when the engine says it is not displayable or has no value', () => {
    expect(readEngine(parse({ ...full, event_study: { ...eventStudyReply, displayable: false } })).measured).toBeNull()
    expect(readEngine(parse({ ...full, event_study: { ...eventStudyReply, value: null } })).measured).toBeNull()
  })

  it('labels the first-pass estimate as interim data, separate from the measurement', () => {
    const r = readEngine(parse(full))
    expect(r.interim).toMatchObject({ value: -1.2, products: 5, low: -1.7, high: -0.7 })
  })

  it('treats a benchmark as a benchmark, never as the shop\'s own result', () => {
    const r = readEngine(parse({ ...reply, status: 'no_price_variation', business_estimate: null, prior_only: benchmarkReply, event_study: null, identification: null }))
    expect(r.prior).toMatchObject({ kind: 'benchmark', value: -1.8, usableForPricing: false })
    expect(r.interim).toBeNull()
    expect(r.measured).toBeNull()
  })

  it('treats a prior_only label as a benchmark even when the status is ok', () => {
    const r = readEngine(parse({ ...full, prior_adjusted: benchmarkReply }))
    expect(r.prior?.kind).toBe('benchmark')
  })

  it('reports a blend with its own-data headline', () => {
    const r = readEngine(parse(full))
    expect(r.prior).toMatchObject({ kind: 'blend', headline: 'Based 77% on your own data', usableForPricing: true })
  })

  it('shows at most three de-duplicated notes', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ code: `w${i % 4}`, message: `note ${i % 4}` }))
    expect(readEngine(parse({ ...full, warnings: many })).notes).toEqual(['note 0', 'note 1', 'note 2'])
  })
})
