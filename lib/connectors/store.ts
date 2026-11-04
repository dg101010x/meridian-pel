// Server-only reads and writes of pos_connections and price_changes. Mirrors lib/results-store.ts: the service
// role when SUPABASE_SERVICE_ROLE_KEY is set, otherwise a payload signed with RESULTS_SIGNING_KEY and checked by
// public.pos_signed_call under the caller's own token. Callers check membership before calling.

import type { SupabaseClient } from '@supabase/supabase-js'
import { signedBody, signPayload } from '../results-store'
import type { Provider } from './types'

export type ConnectionSecrets = {
  id: string
  business_id: string
  provider: Provider
  external_merchant_id: string | null
  external_location_id: string | null
  access_token_enc: string | null
  refresh_token_enc: string | null
  token_expires_at: string | null
  scopes: string[]
  status: 'active' | 'revoked' | 'error'
  last_synced_at: string | null
  last_error: string | null
}

export type ConnectionUpsert = {
  business_id: string
  provider: Provider
  external_merchant_id: string | null
  external_location_id: string | null
  access_token_enc: string
  refresh_token_enc: string | null
  token_expires_at: string | null
  scopes: string[]
  /** When the owner agreed to Meridian analysing this shop's sales for this shop only. Required. */
  consented_at: string
  consented_by: string
}

export type ConnectionPatch = Partial<
  Pick<ConnectionSecrets, 'access_token_enc' | 'refresh_token_enc' | 'token_expires_at' | 'status' | 'last_synced_at' | 'last_error'>
> & { refresh_locked_until?: string | null }

type Out<T> = { ok: true; value: T } | { ok: false; reason: string }

const SECRET_COLUMNS =
  'id,business_id,provider,external_merchant_id,external_location_id,access_token_enc,refresh_token_enc,token_expires_at,scopes,status,last_synced_at,last_error'

async function signedCall<T>(user: SupabaseClient, op: string, fields: Record<string, unknown>): Promise<Out<T>> {
  const key = process.env.RESULTS_SIGNING_KEY
  if (!key) return { ok: false, reason: 'no service role key or signing key is configured' }
  const payload = signedBody({ op, ...fields })
  const { data, error } = await user.rpc('pos_signed_call', { p_payload: payload, p_signature: signPayload(payload, key) })
  if (error) return { ok: false, reason: error.message }
  return { ok: true, value: data as T }
}

export async function saveConnection(admin: SupabaseClient | null, user: SupabaseClient, row: ConnectionUpsert): Promise<Out<string>> {
  if (admin) {
    const { data, error } = await admin
      .from('pos_connections')
      .upsert({ ...row, status: 'active', last_error: null, refresh_locked_until: null }, { onConflict: 'business_id,provider' })
      .select('id')
      .single<{ id: string }>()
    return data ? { ok: true, value: data.id } : { ok: false, reason: error?.message ?? 'upsert failed' }
  }
  // consented_by comes from auth.uid() inside the function.
  const { consented_by: _by, ...fields } = row
  void _by
  const out = await signedCall<{ id: string }>(user, 'connection_upsert', fields)
  return out.ok ? { ok: true, value: out.value.id } : out
}

export async function loadConnection(
  admin: SupabaseClient | null,
  user: SupabaseClient,
  businessId: string,
  provider: Provider,
): Promise<Out<ConnectionSecrets | null>> {
  if (admin) {
    const { data, error } = await admin
      .from('pos_connections')
      .select(SECRET_COLUMNS)
      .eq('business_id', businessId)
      .eq('provider', provider)
      .maybeSingle<ConnectionSecrets>()
    return error ? { ok: false, reason: error.message } : { ok: true, value: data ?? null }
  }
  return signedCall<ConnectionSecrets | null>(user, 'connection_secrets', { business_id: businessId, provider })
}

export async function updateConnection(
  admin: SupabaseClient | null,
  user: SupabaseClient,
  businessId: string,
  id: string,
  patch: ConnectionPatch,
): Promise<Out<string>> {
  if (admin) {
    const { error } = await admin.from('pos_connections').update(patch).eq('id', id).eq('business_id', businessId)
    return error ? { ok: false, reason: error.message } : { ok: true, value: id }
  }
  const out = await signedCall<{ id: string }>(user, 'connection_update', { business_id: businessId, id, ...patch })
  return out.ok ? { ok: true, value: id } : out
}

/** Compare-and-set on refresh_locked_until, so two requests never refresh the same connection at once. */
export async function claimRefresh(
  admin: SupabaseClient | null,
  user: SupabaseClient,
  businessId: string,
  id: string,
  now: Date = new Date(),
): Promise<Out<boolean>> {
  if (admin) {
    const nowIso = now.toISOString()
    const { data, error } = await admin
      .from('pos_connections')
      .update({ refresh_locked_until: new Date(now.getTime() + 60_000).toISOString() })
      .eq('id', id)
      .eq('business_id', businessId)
      .or(`refresh_locked_until.is.null,refresh_locked_until.lt.${nowIso}`)
      .select('id')
    return error ? { ok: false, reason: error.message } : { ok: true, value: (data ?? []).length > 0 }
  }
  const out = await signedCall<{ claimed: boolean }>(user, 'connection_claim_refresh', { business_id: businessId, id })
  return out.ok ? { ok: true, value: out.value?.claimed === true } : out
}

export type PriceChangeCreate = {
  business_id: string
  connection_id: string
  external_variation_id: string
  product: string
  old_price: number | null
  new_price: number
  approved_by: string
}

export async function createPriceChange(admin: SupabaseClient | null, user: SupabaseClient, row: PriceChangeCreate): Promise<Out<string>> {
  if (admin) {
    const { data, error } = await admin
      .from('price_changes')
      .insert({ ...row, source: 'digest', status: 'pending' })
      .select('id')
      .single<{ id: string }>()
    return data ? { ok: true, value: data.id } : { ok: false, reason: error?.message ?? 'insert failed' }
  }
  // approved_by comes from auth.uid() inside the function, never from the payload.
  const { approved_by: _ignored, ...fields } = row
  void _ignored
  const out = await signedCall<{ id: string }>(user, 'price_change_create', fields)
  return out.ok ? { ok: true, value: out.value.id } : out
}

export async function finishPriceChange(
  admin: SupabaseClient | null,
  user: SupabaseClient,
  businessId: string,
  id: string,
  result: { status: 'applied' | 'failed'; error: string | null; old_price: number | null },
): Promise<Out<string>> {
  if (admin) {
    const { error } = await admin
      .from('price_changes')
      .update({
        status: result.status,
        error: result.error,
        ...(result.old_price !== null ? { old_price: result.old_price } : {}),
        ...(result.status === 'applied' ? { applied_at: new Date().toISOString() } : {}),
      })
      .eq('id', id)
      .eq('business_id', businessId)
      .eq('status', 'pending')
    return error ? { ok: false, reason: error.message } : { ok: true, value: id }
  }
  const out = await signedCall<{ id: string }>(user, 'price_change_finish', { business_id: businessId, id, ...result })
  return out.ok ? { ok: true, value: id } : out
}
