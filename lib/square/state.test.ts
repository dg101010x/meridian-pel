import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signState, verifyState } from './state'

beforeEach(() => vi.stubEnv('SQUARE_STATE_KEY', 'made-up-state-key-for-tests-0123456789'))
afterEach(() => vi.unstubAllEnvs())

const NOW = 1_800_000_000_000

describe('oauth state', () => {
  it('round trips user, env and a nonce', () => {
    const s = signState({ userId: 'user-1', env: 'sandbox' }, NOW)
    const v = verifyState(s, NOW + 1000)
    expect(v).toMatchObject({ userId: 'user-1', env: 'sandbox' })
    expect(v?.nonce).toBeTruthy()
  })

  it('gives a different nonce each time', () => {
    const a = verifyState(signState({ userId: 'u', env: 'sandbox' }, NOW), NOW)
    const b = verifyState(signState({ userId: 'u', env: 'sandbox' }, NOW), NOW)
    expect(a?.nonce).not.toBe(b?.nonce)
  })

  it('expires after 10 minutes', () => {
    const s = signState({ userId: 'u', env: 'production' }, NOW)
    expect(verifyState(s, NOW + 10 * 60 * 1000 - 1)).not.toBeNull()
    expect(verifyState(s, NOW + 10 * 60 * 1000)).toBeNull()
  })

  it('rejects a bad signature or a different key', () => {
    const s = signState({ userId: 'u', env: 'sandbox' }, NOW)
    const [body, sig] = s.split('.')
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1)
    expect(verifyState(`${body}.${flipped}`, NOW)).toBeNull()
    vi.stubEnv('SQUARE_STATE_KEY', 'another-made-up-key-0123456789abcdef')
    expect(verifyState(s, NOW)).toBeNull()
  })

  it('rejects a payload whose env was changed (signature no longer matches)', () => {
    const s = signState({ userId: 'u', env: 'sandbox' }, NOW)
    const [body, sig] = s.split('.')
    const p = JSON.parse(Buffer.from(body, 'base64url').toString())
    p.e = 'production'
    const forged = Buffer.from(JSON.stringify(p)).toString('base64url')
    expect(verifyState(`${forged}.${sig}`, NOW)).toBeNull()
  })

  it('returns null for malformed input and never throws', () => {
    for (const bad of ['', 'abc', 'a.b.c', '.', 'a.', '.b', '%%%.%%%', null as unknown as string, 42 as unknown as string]) {
      expect(verifyState(bad, NOW)).toBeNull()
    }
  })

  it('returns null when the key is missing', () => {
    const s = signState({ userId: 'u', env: 'sandbox' }, NOW)
    vi.stubEnv('SQUARE_STATE_KEY', '')
    expect(verifyState(s, NOW)).toBeNull()
  })
})
