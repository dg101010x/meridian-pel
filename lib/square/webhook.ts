// Server only. Square webhook handling: signature check, then act on the few events we care about.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logEvent } from './server-db'

export const SIGNATURE_HEADER = 'x-square-hmacsha256-signature'

/**
 * Square signs HMAC-SHA256(key, notificationUrl + rawBody) and sends it base64 in a header. The URL must be the
 * exact one registered in the Square developer console, so it comes from configuration, never from the request.
 */
export function verifySignature(input: { rawBody: string; header: string | null; url: string; key: string }): boolean {
  if (!input.header || !input.key || !input.url) return false
  const expected = createHmac('sha256', input.key).update(input.url + input.rawBody).digest()
  let given: Buffer
  try {
    given = Buffer.from(input.header, 'base64')
  } catch {
    return false
  }
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export type WebhookOutcome = { handled: boolean; kind: string; connections: number }

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`Database error while ${what}${error?.message ? `: ${error.message}` : ''}`)
}

/**
 * A merchant who removes Meridian in Square's dashboard revokes our tokens without telling us. Mark every connection
 * for that merchant revoked and erase the stored tokens, so nothing keeps trying them. Sales and results stay until the
 * owner disconnects or reconnects. Safe to receive twice: Square retries deliveries.
 */
async function revokeMerchant(db: SupabaseClient, merchantId: string): Promise<number> {
  const { data, error } = await db.from('sq_connections').select('id').eq('merchant_id', merchantId)
  if (error) fail('finding the connection', error)
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id)
  for (const id of ids) {
    const { error: upErr } = await db.from('sq_connections').update({ status: 'revoked' }).eq('id', id)
    if (upErr) fail('marking the connection revoked', upErr)
    const { error: delErr } = await db.from('sq_tokens').delete().eq('connection_id', id)
    if (delErr) fail('erasing stored tokens', delErr)
    try {
      await logEvent(db, id, 'revoked_by_merchant', {})
    } catch {
      // The note is nice to have; the revocation itself has already happened.
    }
  }
  return ids.length
}

export async function handleEvent(db: SupabaseClient, event: unknown): Promise<WebhookOutcome> {
  const e = (event && typeof event === 'object' ? event : {}) as { type?: unknown; merchant_id?: unknown }
  const kind = typeof e.type === 'string' ? e.type : 'unknown'
  if (kind === 'oauth.authorization.revoked' && typeof e.merchant_id === 'string' && e.merchant_id) {
    return { handled: true, kind, connections: await revokeMerchant(db, e.merchant_id) }
  }
  // Anything else is acknowledged and ignored: Square retries a non-2xx answer for days.
  return { handled: false, kind, connections: 0 }
}
