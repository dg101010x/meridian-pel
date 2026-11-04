import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigError } from './config'
import { decryptSecret, encryptSecret } from './crypto'

beforeEach(() => vi.stubEnv('SQUARE_TOKEN_KEY', randomBytes(32).toString('base64')))
afterEach(() => vi.unstubAllEnvs())

describe('token crypto', () => {
  it('round trips and uses the v1 format', () => {
    const ct = encryptSecret('made-up-token')
    expect(ct.startsWith('v1.')).toBe(true)
    expect(ct.split('.')).toHaveLength(4)
    expect(ct).not.toContain('made-up-token')
    expect(decryptSecret(ct)).toBe('made-up-token')
  })

  it('uses a fresh IV every time', () => {
    const a = encryptSecret('same')
    const b = encryptSecret('same')
    expect(a).not.toBe(b)
    expect(a.split('.')[1]).not.toBe(b.split('.')[1])
  })

  it('rejects tampering in any part', () => {
    const parts = encryptSecret('made-up-token').split('.')
    for (const i of [1, 2, 3]) {
      const t = [...parts]
      const buf = Buffer.from(t[i], 'base64url')
      buf[0] ^= 1
      t[i] = buf.toString('base64url')
      expect(() => decryptSecret(t.join('.'))).toThrow('Could not decrypt')
    }
  })

  it('rejects unknown versions and garbage without echoing input', () => {
    const ct = encryptSecret('x')
    expect(() => decryptSecret(ct.replace(/^v1/, 'v2'))).toThrow('Could not decrypt')
    expect(() => decryptSecret('not-a-ciphertext-secret')).toThrow('Could not decrypt')
  })

  it('fails with another key', () => {
    const ct = encryptSecret('x')
    vi.stubEnv('SQUARE_TOKEN_KEY', randomBytes(32).toString('base64'))
    expect(() => decryptSecret(ct)).toThrow('Could not decrypt')
  })

  it('requires a 32-byte key', () => {
    vi.stubEnv('SQUARE_TOKEN_KEY', randomBytes(16).toString('base64'))
    expect(() => encryptSecret('x')).toThrow(ConfigError)
    vi.stubEnv('SQUARE_TOKEN_KEY', '')
    expect(() => encryptSecret('x')).toThrow(ConfigError)
  })
})
