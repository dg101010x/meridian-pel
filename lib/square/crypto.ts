import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { ConfigError } from './config'

const VERSION = 'v1'

function key(): Buffer {
  const raw = process.env.SQUARE_TOKEN_KEY
  if (!raw) throw new ConfigError(['SQUARE_TOKEN_KEY'])
  const buf = Buffer.from(raw, 'base64')
  if (buf.length !== 32) throw new ConfigError(['SQUARE_TOKEN_KEY (must be base64 of exactly 32 bytes)'])
  return buf
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext>, each part base64url. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.')
}

export function decryptSecret(ct: string): string {
  const k = key() // configuration problems surface as ConfigError, distinct from bad ciphertext
  try {
    const parts = ct.split('.')
    if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('bad format')
    const iv = Buffer.from(parts[1], 'base64url')
    const tag = Buffer.from(parts[2], 'base64url')
    if (iv.length !== 12 || tag.length !== 16) throw new Error('bad format')
    const decipher = createDecipheriv('aes-256-gcm', k, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('Could not decrypt stored secret')
  }
}
