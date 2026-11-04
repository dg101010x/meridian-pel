// AES-256-GCM for provider tokens at rest, and HMAC for the OAuth state. The key is CONNECTOR_TOKEN_KEY:
// 32 random bytes, base64 (`openssl rand -base64 32`). Nothing here logs or returns a plaintext token
// in an error message.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

const VERSION = 'v1'

export function connectorKey(raw: string | undefined = process.env.CONNECTOR_TOKEN_KEY): Buffer | null {
  if (!raw) return null
  const key = Buffer.from(raw.trim(), 'base64')
  return key.length === 32 ? key : null
}

function requireKey(key?: Buffer | null): Buffer {
  const k = key ?? connectorKey()
  if (!k) throw new Error('CONNECTOR_TOKEN_KEY is missing or is not 32 bytes of base64')
  return k
}

const b64url = (b: Buffer) => b.toString('base64url')

/** Returns `v1.<iv>.<ciphertext>.<tag>`; the label is bound as associated data so a token cannot be swapped into another column. */
export function encryptToken(plain: string, label: string, key?: Buffer | null): string {
  const k = requireKey(key)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', k, iv)
  cipher.setAAD(Buffer.from(label, 'utf8'))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [VERSION, b64url(iv), b64url(body), b64url(cipher.getAuthTag())].join('.')
}

/** Throws a generic error on any tampering, wrong key or wrong label. */
export function decryptToken(sealed: string, label: string, key?: Buffer | null): string {
  const k = requireKey(key)
  const parts = sealed.split('.')
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('stored token is not in the expected format')
  try {
    const [, iv, body, tag] = parts.map((p) => Buffer.from(p, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', k, iv)
    decipher.setAAD(Buffer.from(label, 'utf8'))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('stored token could not be decrypted')
  }
}

function stateKey(key?: Buffer | null): Buffer {
  return Buffer.from(hkdfSync('sha256', requireKey(key), Buffer.alloc(0), 'meridian-oauth-state', 32))
}

export type OAuthState = { userId: string; businessId: string; nonce: string; expiresAt: number }

export function signState(s: OAuthState, key?: Buffer | null): string {
  const body = b64url(Buffer.from(JSON.stringify({ u: s.userId, b: s.businessId, n: s.nonce, e: s.expiresAt }), 'utf8'))
  const sig = b64url(createHmac('sha256', stateKey(key)).update(body).digest())
  return `${body}.${sig}`
}

export function verifyState(state: string, now = Date.now(), key?: Buffer | null): OAuthState | null {
  const [body, sig, extra] = state.split('.')
  if (!body || !sig || extra !== undefined) return null
  const expected = createHmac('sha256', stateKey(key)).update(body).digest()
  const given = Buffer.from(sig, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (typeof v.u !== 'string' || typeof v.b !== 'string' || typeof v.n !== 'string' || typeof v.e !== 'number') return null
    if (v.e < now) return null
    return { userId: v.u, businessId: v.b, nonce: v.n, expiresAt: v.e }
  } catch {
    return null
  }
}

export function randomNonce(): string {
  return b64url(randomBytes(18))
}
