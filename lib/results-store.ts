// Server-side writes to computed_results and ai_insights. Browsers cannot insert into either table.
// The server either uses the service role (when SUPABASE_SERVICE_ROLE_KEY is set) or signs the row with
// RESULTS_SIGNING_KEY and hands it to public.store_signed_result, which checks the signature, its age
// (10 minutes) and that the caller belongs to the business, all under the caller's own token.

import { createHmac } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

export type InsightRow = { business_id: string; scope: 'initial' | 'data'; body: string; model: string; grounding: unknown }
export type ResultRow = { business_id: string; upload_id: string | null; kind: 'elasticity' | 'forecast' | 'inventory'; payload: unknown }

type Stored = { ok: true; id: string } | { ok: false; reason: string }

export function signPayload(payload: string, key: string): string {
  return createHmac('sha256', key).update(payload, 'utf8').digest('hex')
}

/** The exact text the database verifies. Key order does not matter to Postgres; the bytes signed do. */
export function signedBody(fields: Record<string, unknown>, now: Date = new Date()): string {
  return JSON.stringify({ ...fields, signed_at: now.toISOString() })
}

async function storeSigned(user: SupabaseClient, table: 'ai_insights' | 'computed_results', fields: Record<string, unknown>): Promise<Stored> {
  const key = process.env.RESULTS_SIGNING_KEY
  if (!key) return { ok: false, reason: 'no service role key or signing key is configured' }
  const payload = signedBody(fields)
  const { data, error } = await user.rpc('store_signed_result', {
    p_table: table,
    p_payload: payload,
    p_signature: signPayload(payload, key),
  })
  if (error || typeof data !== 'string') return { ok: false, reason: error?.message ?? 'no id returned' }
  return { ok: true, id: data }
}

export async function storeInsight(admin: SupabaseClient | null, user: SupabaseClient, row: InsightRow): Promise<Stored> {
  if (admin) {
    const { data, error } = await admin.from('ai_insights').insert(row).select('id').single<{ id: string }>()
    return data ? { ok: true, id: data.id } : { ok: false, reason: error?.message ?? 'insert failed' }
  }
  return storeSigned(user, 'ai_insights', row)
}

export async function storeResults(admin: SupabaseClient | null, user: SupabaseClient, rows: ResultRow[]): Promise<Stored[]> {
  if (admin) {
    const { data, error } = await admin.from('computed_results').insert(rows).select('id')
    if (error || !data) return rows.map(() => ({ ok: false, reason: error?.message ?? 'insert failed' }))
    return data.map((d: { id: string }) => ({ ok: true, id: d.id }))
  }
  const out: Stored[] = []
  for (const row of rows) out.push(await storeSigned(user, 'computed_results', row))
  return out
}
