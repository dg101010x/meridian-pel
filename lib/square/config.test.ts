import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfigError, SQUARE_SCOPES, connectEnabled, squareConfig, writebackEnabled } from './config'

afterEach(() => vi.unstubAllEnvs())

describe('squareConfig', () => {
  it('reads production variables and hosts', () => {
    vi.stubEnv('SQUARE_APPLICATION_ID', 'prod-id')
    vi.stubEnv('SQUARE_APPLICATION_SECRET', 'prod-secret')
    vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
    const c = squareConfig('production')
    expect(c).toMatchObject({ env: 'production', applicationId: 'prod-id', apiBase: 'https://connect.squareup.com', authorizeBase: 'https://connect.squareup.com', redirectUri: 'https://example.test/cb' })
  })

  it('reads sandbox variables and hosts', () => {
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'sb-id')
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 'sb-secret')
    vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
    const c = squareConfig('sandbox')
    expect(c.apiBase).toBe('https://connect.squareupsandbox.com')
    expect(c.applicationSecret).toBe('sb-secret')
  })

  it('names missing variables without leaking values', () => {
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', '')
    vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 'super-secret-value')
    vi.stubEnv('SQUARE_REDIRECT_URI', '')
    let err: unknown
    try { squareConfig('sandbox') } catch (e) { err = e }
    expect(err).toBeInstanceOf(ConfigError)
    const ce = err as ConfigError
    expect(ce.missing).toEqual(['SQUARE_SANDBOX_APPLICATION_ID', 'SQUARE_REDIRECT_URI'])
    expect(ce.message).not.toContain('super-secret-value')
  })
})

describe('flags and scopes', () => {
  it('only the exact string "true" enables', () => {
    vi.stubEnv('CONNECT_ENABLED', 'true')
    vi.stubEnv('SQUARE_WRITEBACK_ENABLED', '1')
    expect(connectEnabled()).toBe(true)
    expect(writebackEnabled()).toBe(false)
  })
  it('requests the four scopes', () => {
    expect([...SQUARE_SCOPES]).toEqual(['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ', 'ITEMS_WRITE'])
  })
})
