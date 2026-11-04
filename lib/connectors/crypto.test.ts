import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { connectorKey, decryptToken, encryptToken, signState, verifyState } from './crypto'

const key = randomBytes(32)

describe('token encryption', () => {
  it('round-trips and never contains the plaintext', () => {
    const sealed = encryptToken('EAAAsecret-token', 'square:access:b1', key)
    expect(sealed.startsWith('v1.')).toBe(true)
    expect(sealed).not.toContain('EAAAsecret')
    expect(decryptToken(sealed, 'square:access:b1', key)).toBe('EAAAsecret-token')
  })

  it('uses a fresh IV each time', () => {
    expect(encryptToken('same', 'l', key)).not.toBe(encryptToken('same', 'l', key))
  })

  it('detects tampering, a wrong label and a wrong key', () => {
    const sealed = encryptToken('EAAAsecret-token', 'square:access:b1', key)
    const parts = sealed.split('.')
    const body = Buffer.from(parts[2], 'base64url')
    body[0] ^= 1
    const tampered = [parts[0], parts[1], body.toString('base64url'), parts[3]].join('.')
    expect(() => decryptToken(tampered, 'square:access:b1', key)).toThrow('could not be decrypted')
    expect(() => decryptToken(sealed, 'square:refresh:b1', key)).toThrow('could not be decrypted')
    expect(() => decryptToken(sealed, 'square:access:b1', randomBytes(32))).toThrow('could not be decrypted')
    expect(() => decryptToken('garbage', 'x', key)).toThrow('expected format')
  })

  it('error messages never include the token', () => {
    const sealed = encryptToken('EAAAsecret-token', 'a', key)
    try {
      decryptToken(sealed, 'b', key)
    } catch (e) {
      expect(String(e)).not.toContain('EAAAsecret')
    }
  })

  it('accepts only a 32-byte base64 key', () => {
    expect(connectorKey(undefined)).toBeNull()
    expect(connectorKey(randomBytes(16).toString('base64'))).toBeNull()
    expect(connectorKey(randomBytes(32).toString('base64'))?.length).toBe(32)
  })
})

describe('OAuth state', () => {
  const s = { userId: 'u1', businessId: 'b1', nonce: 'n1', expiresAt: 2_000 }
  it('verifies a good state and rejects tampering or expiry', () => {
    const signed = signState(s, key)
    expect(verifyState(signed, 1_000, key)).toEqual(s)
    expect(verifyState(signed, 3_000, key)).toBeNull()
    const [body, sig] = signed.split('.')
    const forged = Buffer.from(JSON.stringify({ u: 'attacker', b: 'b1', n: 'n1', e: 2_000 })).toString('base64url')
    expect(verifyState(`${forged}.${sig}`, 1_000, key)).toBeNull()
    expect(verifyState(`${body}.${sig}x`, 1_000, key)).toBeNull()
    expect(verifyState(signed, 1_000, randomBytes(32))).toBeNull()
  })
})
