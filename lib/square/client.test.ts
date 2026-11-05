import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SquareError, squareFetch } from './client'
import { SQUARE_VERSION } from './config'

const TOKEN = 'made-up-access-token-xyz'

function res(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers })
}

beforeEach(() => vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'x'))
afterEach(() => vi.unstubAllEnvs())

function setup(...responses: Response[]) {
  const fetchFn = vi.fn()
  for (const r of responses) fetchFn.mockResolvedValueOnce(r)
  const sleep = vi.fn().mockResolvedValue(undefined)
  return { fetchFn: fetchFn as unknown as typeof fetch, mock: fetchFn, sleep }
}
beforeEach(() => {
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 's')
  vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
})

describe('squareFetch', () => {
  it('sends auth, version and content-type to the right host with the query', async () => {
    const { fetchFn, mock, sleep } = setup(res(200, { ok: 1 }))
    const out = await squareFetch(
      'sandbox', TOKEN, '/v2/locations', { query: { limit: '5' } }, { fetchFn, sleep },
    )
    expect(out).toEqual({ ok: 1 })
    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://connect.squareupsandbox.com/v2/locations?limit=5')
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}`, 'Square-Version': SQUARE_VERSION, 'Content-Type': 'application/json' })
  })

  it('retries a 429 honouring Retry-After', async () => {
    const { fetchFn, mock, sleep } = setup(res(429, {}, { 'Retry-After': '2' }), res(200, { ok: true }))
    await squareFetch('sandbox', TOKEN, '/v2/locations', {}, { fetchFn, sleep })
    expect(mock).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(2000)
  })

  it('retries a 503 with backoff and gives up after maxRetries', async () => {
    const { fetchFn, mock, sleep } = setup(res(503), res(503), res(200, { ok: true }))
    await squareFetch('sandbox', TOKEN, '/v2/locations', {}, { fetchFn, sleep })
    expect(mock).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    const s2 = setup(res(503), res(503), res(503, { errors: [{ code: 'SERVICE_UNAVAILABLE' }] }))
    await expect(squareFetch('sandbox', TOKEN, '/x', {}, { fetchFn: s2.fetchFn, sleep: s2.sleep, maxRetries: 2 })).rejects.toMatchObject({ status: 503 })
    expect(s2.mock).toHaveBeenCalledTimes(3)
  })

  it('does not retry a 400 and throws SquareError without the token', async () => {
    const { fetchFn, mock, sleep } = setup(res(400, { errors: [{ category: 'INVALID_REQUEST_ERROR', code: 'BAD_REQUEST', detail: 'Bad field' }] }))
    let err: unknown
    try { await squareFetch('sandbox', TOKEN, '/v2/x', {}, { fetchFn, sleep }) } catch (e) { err = e }
    expect(err).toBeInstanceOf(SquareError)
    const se = err as SquareError
    expect(se.status).toBe(400)
    expect(se.errors[0]).toMatchObject({ code: 'BAD_REQUEST', detail: 'Bad field' })
    expect(se.message).toContain('BAD_REQUEST')
    expect(se.message).not.toContain(TOKEN)
    expect(mock).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('does not retry a POST without idempotency_key', async () => {
    const { fetchFn, mock, sleep } = setup(res(503), res(200))
    await expect(squareFetch('sandbox', TOKEN, '/v2/catalog/object', { method: 'POST', body: { a: 1 } }, { fetchFn, sleep })).rejects.toMatchObject({ status: 503 })
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('retries a POST that carries an idempotency_key', async () => {
    const { fetchFn, mock, sleep } = setup(res(503), res(200, { done: true }))
    const out = await squareFetch('sandbox', TOKEN, '/v2/catalog/object', { method: 'POST', body: { idempotency_key: 'k1' } }, { fetchFn, sleep })
    expect(out).toEqual({ done: true })
    expect(mock).toHaveBeenCalledTimes(2)
  })

  it('retries a read-only POST when marked idempotent', async () => {
    const { fetchFn, mock, sleep } = setup(res(429), res(200, {}))
    await squareFetch('sandbox', TOKEN, '/v2/orders/search', { body: { limit: 1 }, idempotent: true }, { fetchFn, sleep })
    expect(mock).toHaveBeenCalledTimes(2)
  })

  it('maps a network failure to SquareError status 0 after retries on a GET', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error(`boom ${TOKEN}`)) as unknown as typeof fetch
    const sleep = vi.fn().mockResolvedValue(undefined)
    const err = (await squareFetch('sandbox', TOKEN, '/v2/locations', {}, { fetchFn, sleep, maxRetries: 1 }).catch((e) => e)) as SquareError
    expect(err).toBeInstanceOf(SquareError)
    expect(err.status).toBe(0)
    expect(err.message).not.toContain(TOKEN)
  })
})
