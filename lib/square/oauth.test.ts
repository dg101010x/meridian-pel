import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SquareError } from './client'
import { ConfigError } from './config'
import { buildAuthorizeUrl, exchangeCode, listLocations, refreshAccessToken, revokeToken } from './oauth'

beforeEach(() => {
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'sandbox-app-id')
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 'sandbox-app-secret')
  vi.stubEnv('SQUARE_APPLICATION_ID', 'prod-app-id')
  vi.stubEnv('SQUARE_APPLICATION_SECRET', 'prod-app-secret')
  vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/api/square/callback')
})
afterEach(() => vi.unstubAllEnvs())

const tokenBody = {
  access_token: 'at-1', refresh_token: 'rt-1', expires_at: '2026-12-01T00:00:00Z', merchant_id: 'M1', token_type: 'bearer',
}
const okFetch = (body: unknown, status = 200) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>

describe('buildAuthorizeUrl', () => {
  it('has client id, scopes, session=false, state and redirect', () => {
    const u = new URL(buildAuthorizeUrl('sandbox', 'state-123'))
    expect(u.origin + u.pathname).toBe('https://connect.squareupsandbox.com/oauth2/authorize')
    expect(u.searchParams.get('client_id')).toBe('sandbox-app-id')
    expect(u.searchParams.get('scope')).toBe('MERCHANT_PROFILE_READ ORDERS_READ ITEMS_READ ITEMS_WRITE')
    expect(u.searchParams.get('session')).toBe('false')
    expect(u.searchParams.get('state')).toBe('state-123')
    expect(u.searchParams.get('redirect_uri')).toBe('https://example.test/api/square/callback')
    expect(u.toString()).not.toContain('sandbox-app-secret')
  })
  it('uses the production host and id', () => {
    const u = new URL(buildAuthorizeUrl('production', 's'))
    expect(u.origin).toBe('https://connect.squareup.com')
    expect(u.searchParams.get('client_id')).toBe('prod-app-id')
  })
  it('throws ConfigError when unconfigured', () => {
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', '')
    expect(() => buildAuthorizeUrl('sandbox', 's')).toThrow(ConfigError)
  })
})

describe('exchangeCode', () => {
  it('posts the authorization_code grant and maps the response', async () => {
    const f = okFetch(tokenBody)
    const t = await exchangeCode('sandbox', 'code-9', f)
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('https://connect.squareupsandbox.com/oauth2/token')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      client_id: 'sandbox-app-id', client_secret: 'sandbox-app-secret', code: 'code-9',
      grant_type: 'authorization_code', redirect_uri: 'https://example.test/api/square/callback',
    })
    expect(t).toMatchObject({ accessToken: 'at-1', refreshToken: 'rt-1', merchantId: 'M1' })
    expect(t.expiresAt?.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(t.scopes).toContain('ORDERS_READ')
  })

  it('maps Square errors without leaking the secret or code', async () => {
    const f = okFetch({ errors: [{ category: 'AUTHENTICATION_ERROR', code: 'UNAUTHORIZED', detail: 'Bad code' }] }, 401)
    const err = await exchangeCode('sandbox', 'code-9', f).catch((e) => e)
    expect(err).toBeInstanceOf(SquareError)
    expect(err.status).toBe(401)
    expect(err.message).toContain('UNAUTHORIZED')
    expect(err.message).not.toContain('sandbox-app-secret')
    expect(err.message).not.toContain('code-9')
  })

  it('maps the OAuth error / error_description shape', async () => {
    const err = await exchangeCode('sandbox', 'c', okFetch({ error: 'invalid_grant', error_description: 'expired' }, 400)).catch((e) => e)
    expect(err.errors[0]).toMatchObject({ code: 'invalid_grant', detail: 'expired' })
  })

  it('rejects a response with no access token or merchant', async () => {
    await expect(exchangeCode('sandbox', 'c', okFetch({ token_type: 'bearer' }))).rejects.toBeInstanceOf(SquareError)
  })

  it('maps a network failure to SquareError', async () => {
    const f = vi.fn().mockRejectedValue(new Error('down')) as unknown as typeof fetch
    await expect(exchangeCode('sandbox', 'c', f)).rejects.toMatchObject({ status: 0 })
  })
})

describe('refreshAccessToken and revokeToken', () => {
  it('posts the refresh_token grant', async () => {
    const f = okFetch({ ...tokenBody, refresh_token: undefined })
    const t = await refreshAccessToken('production', 'rt-old', f)
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('https://connect.squareup.com/oauth2/token')
    expect(JSON.parse(init.body)).toEqual({ client_id: 'prod-app-id', client_secret: 'prod-app-secret', grant_type: 'refresh_token', refresh_token: 'rt-old' })
    expect(t.refreshToken).toBeNull()
  })

  it('revokes with the Client authorization header', async () => {
    const f = okFetch({ success: true })
    await revokeToken('sandbox', 'at-1', f)
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('https://connect.squareupsandbox.com/oauth2/revoke')
    expect(init.headers.Authorization).toBe('Client sandbox-app-secret')
    expect(JSON.parse(init.body)).toEqual({ client_id: 'sandbox-app-id', access_token: 'at-1' })
  })
})

describe('listLocations', () => {
  it('maps locations', async () => {
    const f = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ locations: [{ id: 'L1', name: 'Main', status: 'ACTIVE', currency: 'USD', business_name: 'Cafe' }, { id: 'L2', name: 'Pop-up', status: 'INACTIVE', currency: 'USD' }] }), { status: 200 }),
    )
    const orig = globalThis.fetch
    globalThis.fetch = f as unknown as typeof fetch
    try {
      const out = await listLocations('sandbox', 'at-1')
      expect(out).toEqual([
        { id: 'L1', name: 'Main', status: 'ACTIVE', currency: 'USD', businessName: 'Cafe' },
        { id: 'L2', name: 'Pop-up', status: 'INACTIVE', currency: 'USD' },
      ])
      expect(f.mock.calls[0][0]).toBe('https://connect.squareupsandbox.com/v2/locations')
    } finally {
      globalThis.fetch = orig
    }
  })
})
