import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ConfigError, type SquareEnv } from './config'

export const STATE_TTL_MS = 10 * 60 * 1000

function stateKey(): string {
  const k = process.env.SQUARE_STATE_KEY
  if (!k) throw new ConfigError(['SQUARE_STATE_KEY'])
  return k
}

function mac(payload: string, key: string): Buffer {
  return createHmac('sha256', key).update(payload).digest()
}

/** Signed, short-lived OAuth state bound to the user and environment. Throws ConfigError if the key is missing. */
export function signState(input: { userId: string; env: SquareEnv }, nowMs: number = Date.now()): string {
  const body = Buffer.from(
    JSON.stringify({ u: input.userId, e: input.env, n: randomBytes(16).toString('base64url'), exp: nowMs + STATE_TTL_MS }),
  ).toString('base64url')
  return `${body}.${mac(body, stateKey()).toString('base64url')}`
}

/** Returns the payload, or null on ANY problem (bad shape, signature, expiry, missing key). Never throws. */
export function verifyState(
  token: string,
  nowMs: number = Date.now(),
): { userId: string; env: SquareEnv; nonce: string } | null {
  try {
    if (typeof token !== 'string') return null
    const parts = token.split('.')
    if (parts.length !== 2) return null
    const [body, sig] = parts
    const expected = mac(body, stateKey())
    const given = Buffer.from(sig, 'base64url')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof p.u !== 'string' || !p.u) return null
    if (p.e !== 'sandbox' && p.e !== 'production') return null
    if (typeof p.n !== 'string' || typeof p.exp !== 'number') return null
    if (nowMs >= p.exp) return null
    return { userId: p.u, env: p.e, nonce: p.n }
  } catch {
    return null
  }
}
