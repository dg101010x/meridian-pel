import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => {
  class ConfigError extends Error {
    missing: string[] = ['X']
  }
  return {
    ConfigError,
    enabled: true,
    userFromRequest: vi.fn(),
    buildAuthorizeUrl: vi.fn(),
    signState: vi.fn(),
    verifyState: vi.fn(),
    exchangeCode: vi.fn(),
    revokeToken: vi.fn(),
    listLocations: vi.fn(),
    serviceClient: vi.fn(),
    upsertConnection: vi.fn(),
    saveTokens: vi.fn(),
    getValidAccessToken: vi.fn(),
    deleteConnection: vi.fn(),
    logEvent: vi.fn(),
    row: null as null | { id: string; owner_id: string; env: string },
  }
})

vi.mock('@/lib/square/config', () => ({ ConfigError: m.ConfigError, connectEnabled: () => m.enabled }))
vi.mock('@/lib/square/auth', () => ({ userFromRequest: m.userFromRequest }))
vi.mock('@/lib/square/state', () => ({ signState: m.signState, verifyState: m.verifyState }))
vi.mock('@/lib/square/oauth', () => ({
  buildAuthorizeUrl: m.buildAuthorizeUrl,
  exchangeCode: m.exchangeCode,
  revokeToken: m.revokeToken,
  listLocations: m.listLocations,
}))
vi.mock('@/lib/square/server-db', () => ({
  serviceClient: m.serviceClient,
  upsertConnection: m.upsertConnection,
  saveTokens: m.saveTokens,
  getValidAccessToken: m.getValidAccessToken,
  deleteConnection: m.deleteConnection,
  logEvent: m.logEvent,
}))

import { POST as authorize } from './authorize/route'
import { GET as callback } from './callback/route'
import { POST as disconnect } from './disconnect/route'

const ID = '11111111-1111-4111-8111-111111111111'
const SECRET_CODE = 'sq0cax-SECRET-CODE'
const SECRET_TOKEN = 'EAAA-SECRET-TOKEN'

function post(path: string, body: unknown): Request {
  return new Request(`https://app.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
    body: JSON.stringify(body),
  })
}
const get = (query: string) => new Request(`https://app.test/api/square/callback?${query}`)

let errorSpy: ReturnType<typeof vi.spyOn>
let logSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.resetAllMocks()
  m.enabled = true
  m.row = { id: ID, owner_id: 'u1', env: 'sandbox' }
  m.userFromRequest.mockResolvedValue({ userId: 'u1', email: 'a@b.c' })
  m.signState.mockReturnValue('signed')
  m.buildAuthorizeUrl.mockReturnValue('https://connect.squareupsandbox.com/oauth2/authorize?x=1')
  m.verifyState.mockReturnValue({ userId: 'u1', env: 'sandbox', nonce: 'n' })
  m.exchangeCode.mockResolvedValue({
    accessToken: SECRET_TOKEN,
    refreshToken: 'REFRESH-SECRET',
    expiresAt: '2030-01-01T00:00:00Z',
    merchantId: 'M1',
    scopes: ['ORDERS_READ'],
  })
  m.listLocations.mockResolvedValue([
    { id: 'L0', name: 'Old', status: 'INACTIVE', currency: 'USD' },
    { id: 'L1', name: 'Main St', status: 'ACTIVE', currency: 'USD' },
  ])
  m.upsertConnection.mockResolvedValue({ id: ID })
  m.getValidAccessToken.mockResolvedValue({ accessToken: SECRET_TOKEN, connection: { id: ID } })
  m.revokeToken.mockResolvedValue(undefined)
  m.serviceClient.mockImplementation(() => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: m.row, error: null }) }) }) }),
  }))
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})

describe('flag off', () => {
  it('answers 404 on all three routes and does nothing else', async () => {
    m.enabled = false
    expect((await authorize(post('/api/square/authorize', { env: 'sandbox' }))).status).toBe(404)
    expect((await callback(get('code=c&state=s'))).status).toBe(404)
    expect((await disconnect(post('/api/square/disconnect', { connectionId: ID }))).status).toBe(404)
    expect(m.userFromRequest).not.toHaveBeenCalled()
    expect(m.verifyState).not.toHaveBeenCalled()
    expect(m.serviceClient).not.toHaveBeenCalled()
  })
})

describe('authorize', () => {
  it('401 without a user', async () => {
    m.userFromRequest.mockResolvedValue(null)
    expect((await authorize(post('/api/square/authorize', { env: 'sandbox' }))).status).toBe(401)
  })
  it('400 on a bad env or body', async () => {
    expect((await authorize(post('/api/square/authorize', { env: 'staging' }))).status).toBe(400)
    const notJson = new Request('https://app.test/api/square/authorize', { method: 'POST', body: 'nope' })
    expect((await authorize(notJson)).status).toBe(400)
  })
  it('503 with a plain message on ConfigError', async () => {
    m.buildAuthorizeUrl.mockImplementation(() => {
      throw new m.ConfigError('missing SQUARE_APPLICATION_ID')
    })
    const res = await authorize(post('/api/square/authorize', { env: 'production' }))
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).toContain('Square is not configured for this environment yet.')
    expect(text).not.toContain('SQUARE_APPLICATION_ID')
  })
  it('200 with the url, state bound to the user and env', async () => {
    const res = await authorize(post('/api/square/authorize', { env: 'sandbox' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: 'https://connect.squareupsandbox.com/oauth2/authorize?x=1' })
    expect(m.signState).toHaveBeenCalledWith({ userId: 'u1', env: 'sandbox' })
    expect(m.buildAuthorizeUrl).toHaveBeenCalledWith('sandbox', 'signed')
  })
})

describe('callback', () => {
  const location = (r: Response) => r.headers.get('location') ?? ''

  it('bad state redirects to /connect?error=state and calls nothing else', async () => {
    m.verifyState.mockReturnValue(null)
    const res = await callback(get(`code=${SECRET_CODE}&state=bad`))
    expect(res.status).toBe(302)
    expect(location(res)).toBe('https://app.test/connect?error=state')
    expect(m.exchangeCode).not.toHaveBeenCalled()
    expect(m.listLocations).not.toHaveBeenCalled()
    expect(m.serviceClient).not.toHaveBeenCalled()
    expect(m.saveTokens).not.toHaveBeenCalled()
  })

  it('a Square error param redirects to denied without exchanging anything', async () => {
    const res = await callback(get('error=access_denied&state=s'))
    expect(location(res)).toBe('https://app.test/connect?error=denied')
    expect(m.exchangeCode).not.toHaveBeenCalled()
  })

  it('happy path stores tokens on the first active location and redirects with connected=1', async () => {
    const res = await callback(get(`code=${SECRET_CODE}&state=good`))
    expect(location(res)).toBe('https://app.test/connect?connected=1')
    expect(m.exchangeCode).toHaveBeenCalledWith('sandbox', SECRET_CODE)
    expect(m.upsertConnection).toHaveBeenCalledWith(expect.anything(), {
      ownerId: 'u1',
      env: 'sandbox',
      merchantId: 'M1',
      locationId: 'L1',
      locationName: 'Main St',
      currency: 'USD',
    })
    expect(m.saveTokens).toHaveBeenCalledWith(expect.anything(), ID, {
      accessToken: SECRET_TOKEN,
      refreshToken: 'REFRESH-SECRET',
      expiresAt: '2030-01-01T00:00:00Z',
      scopes: ['ORDERS_READ'],
    })
    expect(m.logEvent).toHaveBeenCalledWith(expect.anything(), ID, 'connected', {
      env: 'sandbox',
      merchant_id: 'M1',
      location_id: 'L1',
    })
  })

  it('no active location redirects to no_location, stores nothing and revokes the token', async () => {
    m.listLocations.mockResolvedValue([{ id: 'L0', name: 'Old', status: 'INACTIVE', currency: 'USD' }])
    const res = await callback(get('code=c&state=good'))
    expect(location(res)).toBe('https://app.test/connect?error=no_location')
    expect(m.upsertConnection).not.toHaveBeenCalled()
    expect(m.revokeToken).toHaveBeenCalledWith('sandbox', SECRET_TOKEN)
  })

  it('a failure redirects to failed', async () => {
    m.exchangeCode.mockRejectedValue(new Error(`bad ${SECRET_CODE}`))
    const res = await callback(get(`code=${SECRET_CODE}&state=good`))
    expect(location(res)).toBe('https://app.test/connect?error=failed')
    m.saveTokens.mockRejectedValue(new Error(SECRET_TOKEN))
    expect(location(await callback(get('code=c&state=good')))).toBe('https://app.test/connect?error=failed')
  })

  it('never puts a code or token in a redirect address or a log line', async () => {
    const responses = [
      await callback(get(`code=${SECRET_CODE}&state=good`)),
      await callback(get(`code=${SECRET_CODE}&state=bad`)),
    ]
    m.exchangeCode.mockRejectedValue(new Error(`${SECRET_CODE} ${SECRET_TOKEN}`))
    responses.push(await callback(get(`code=${SECRET_CODE}&state=good`)))
    for (const r of responses) {
      const loc = location(r)
      expect(loc).not.toContain(SECRET_CODE)
      expect(loc).not.toContain(SECRET_TOKEN)
      expect(loc).not.toContain('REFRESH')
    }
    const logged = JSON.stringify([...errorSpy.mock.calls, ...logSpy.mock.calls])
    expect(logged).not.toContain(SECRET_CODE)
    expect(logged).not.toContain(SECRET_TOKEN)
    expect(logged).not.toContain('REFRESH')
    expect(JSON.stringify(m.logEvent.mock.calls)).not.toMatch(/SECRET|REFRESH/)
  })
})

describe('disconnect', () => {
  it('401 without a user, 400 without a valid id', async () => {
    m.userFromRequest.mockResolvedValue(null)
    expect((await disconnect(post('/api/square/disconnect', { connectionId: ID }))).status).toBe(401)
    m.userFromRequest.mockResolvedValue({ userId: 'u1', email: null })
    expect((await disconnect(post('/api/square/disconnect', { connectionId: 'x' }))).status).toBe(400)
  })

  it('404 when the connection belongs to someone else, and touches nothing', async () => {
    m.row = { id: ID, owner_id: 'someone-else', env: 'sandbox' }
    const res = await disconnect(post('/api/square/disconnect', { connectionId: ID }))
    expect(res.status).toBe(404)
    expect(m.revokeToken).not.toHaveBeenCalled()
    expect(m.deleteConnection).not.toHaveBeenCalled()
  })

  it('404 when the connection does not exist', async () => {
    m.row = null
    expect((await disconnect(post('/api/square/disconnect', { connectionId: ID }))).status).toBe(404)
    expect(m.deleteConnection).not.toHaveBeenCalled()
  })

  it('owner: revokes at Square first, then deletes', async () => {
    const order: string[] = []
    m.revokeToken.mockImplementation(async () => void order.push('revoke'))
    m.deleteConnection.mockImplementation(async () => void order.push('delete'))
    const res = await disconnect(post('/api/square/disconnect', { connectionId: ID }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(m.revokeToken).toHaveBeenCalledWith('sandbox', SECRET_TOKEN)
    expect(order).toEqual(['revoke', 'delete'])
    expect(m.logEvent).toHaveBeenCalledWith(expect.anything(), ID, 'disconnected', { env: 'sandbox', revoked_at_square: true })
  })

  it('still deletes when revoking fails, and records that', async () => {
    m.revokeToken.mockRejectedValue(new Error('nope'))
    const res = await disconnect(post('/api/square/disconnect', { connectionId: ID }))
    expect(res.status).toBe(200)
    expect(m.logEvent).toHaveBeenCalledWith(expect.anything(), ID, 'disconnected', { env: 'sandbox', revoked_at_square: false })
    expect(m.deleteConnection).toHaveBeenCalledWith(expect.anything(), ID)
  })
})
