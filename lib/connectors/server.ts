// Shared by the /api/connect/* and /api/price-changes routes: is Square set up, who is calling, and an open
// connection with fresh tokens. Messages returned here are shown to the owner as they are.

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Business } from '../business'
import { isAllowed } from '../access'
import { bearerToken, createUserClient } from '../supabase-server'
import { connectorKey, decryptToken, encryptToken } from './crypto'
import { SquareConnector, squareConfigFromEnv, type SquareConfig } from './square'
import { claimRefresh, loadConnection, updateConnection, type ConnectionSecrets } from './store'
import { ConnectorError, NOT_SET_UP, type ConnectorTokens } from './types'

export const CALLBACK_PATH = '/api/connect/square/callback'
export const OAUTH_COOKIE = 'meridian_square_oauth'

export function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

export type SquareSetup = { config: SquareConfig; key: Buffer }

/** Null unless SQUARE_APPLICATION_ID, SQUARE_APPLICATION_SECRET and a valid CONNECTOR_TOKEN_KEY are all set. */
export function squareSetup(origin: string): SquareSetup | null {
  const key = connectorKey()
  // VERIFY: the redirect URL must exactly match the one saved in the Square Developer Dashboard.
  const redirect = process.env.SQUARE_REDIRECT_URL || `${origin.replace(/\/+$/, '')}${CALLBACK_PATH}`
  const config = squareConfigFromEnv(redirect)
  return key && config ? { config, key } : null
}

export function notSetUp() {
  return fail(503, NOT_SET_UP)
}

export type Caller = { supabase: SupabaseClient; userId: string; token: string; business: Business; role: 'owner' | 'member' }

/** Signed in, on the allowlist, and a member (or with `owner`, the owner) of the business. Otherwise a ready response. */
export async function authorise(request: Request, businessId: unknown, { owner = false } = {}): Promise<Caller | Response> {
  const token = bearerToken(request.headers.get('authorization'))
  if (!token) return fail(401, 'Sign in again to continue.')
  const supabase = createUserClient(token)
  return authoriseWithToken(supabase, token, businessId, { owner })
}

export async function authoriseWithToken(
  supabase: SupabaseClient,
  token: string,
  businessId: unknown,
  { owner = false } = {},
): Promise<Caller | Response> {
  const { data: auth, error: authError } = await supabase.auth.getUser(token)
  if (authError || !auth?.user) return fail(401, 'Sign in again to continue.')
  if (!(await isAllowed(supabase))) return fail(403, 'Meridian is invite-only for now.')
  if (typeof businessId !== 'string' || !businessId) return fail(400, 'Send a businessId.')
  const { data: business, error: businessError } = await supabase.from('businesses').select('*').eq('id', businessId).maybeSingle<Business>()
  if (businessError) return fail(500, 'Could not load your business.')
  if (!business) return fail(404, 'Business not found.')
  const { data: member } = await supabase
    .from('business_members')
    .select('role')
    .eq('business_id', businessId)
    .eq('user_id', auth.user.id)
    .maybeSingle<{ role: 'owner' | 'member' }>()
  if (!member) return fail(404, 'Business not found.')
  if (owner && member.role !== 'owner') return fail(403, 'Only the owner of this business can do that.')
  return { supabase, userId: auth.user.id, token, business, role: member.role }
}

// Associated-data labels, so an access token cannot be decrypted as a refresh token or for another shop.
export const accessLabel = (businessId: string) => `square:access:${businessId}`
export const refreshLabel = (businessId: string) => `square:refresh:${businessId}`

export function sealTokens(t: ConnectorTokens, businessId: string, key: Buffer) {
  return {
    access_token_enc: encryptToken(t.accessToken, accessLabel(businessId), key),
    refresh_token_enc: t.refreshToken ? encryptToken(t.refreshToken, refreshLabel(businessId), key) : null,
    token_expires_at: t.expiresAt,
  }
}

const REFRESH_WITHIN_MS = 7 * 24 * 3600 * 1000

export type OpenConnection = { row: ConnectionSecrets; connector: SquareConnector; tokens: ConnectorTokens }

/** Loads the shop's Square connection, renews the token when it is close to expiry, and binds the location. */
export async function openSquare(
  setup: SquareSetup,
  admin: SupabaseClient | null,
  user: SupabaseClient,
  businessId: string,
  { fetchFn, now = Date.now() }: { fetchFn?: typeof fetch; now?: number } = {},
): Promise<OpenConnection | { error: string; status: number }> {
  const loaded = await loadConnection(admin, user, businessId, 'square')
  if (!loaded.ok) return { status: 500, error: 'Could not read your Square connection.' }
  const row = loaded.value
  if (!row || row.status === 'revoked' || !row.access_token_enc || !row.external_location_id) {
    return { status: 409, error: 'Square is not connected for this shop. Click Connect Square first.' }
  }
  let tokens: ConnectorTokens
  try {
    tokens = {
      accessToken: decryptToken(row.access_token_enc, accessLabel(businessId), setup.key),
      refreshToken: row.refresh_token_enc ? decryptToken(row.refresh_token_enc, refreshLabel(businessId), setup.key) : null,
      expiresAt: row.token_expires_at,
      merchantId: row.external_merchant_id,
      scopes: row.scopes ?? [],
    }
  } catch {
    return { status: 409, error: 'The saved Square connection can no longer be read. Connect Square again.' }
  }
  const bare = new SquareConnector({ config: setup.config, fetchFn })
  if (tokens.expiresAt && Date.parse(tokens.expiresAt) - now < REFRESH_WITHIN_MS) {
    // Only one request refreshes at a time. One that loses the claim carries on with the current token while it
    // still works, and otherwise asks the owner to retry once the other request has saved the new one.
    const claim = await claimRefresh(admin, user, businessId, row.id, new Date(now))
    if (claim.ok && claim.value) {
      try {
        tokens = await bare.refresh(tokens)
        await updateConnection(admin, user, businessId, row.id, { ...sealTokens(tokens, businessId, setup.key), refresh_locked_until: null })
      } catch (e) {
        const message = e instanceof ConnectorError ? e.message : 'Square did not renew the connection. Connect Square again.'
        await updateConnection(admin, user, businessId, row.id, { status: 'error', last_error: message, refresh_locked_until: null })
        return { status: 502, error: message }
      }
    } else if (Date.parse(tokens.expiresAt) <= now) {
      return { status: 409, error: 'Square is renewing the connection. Try again in a minute.' }
    }
  }
  let timeZone = 'UTC'
  try {
    timeZone = (await bare.location(tokens.accessToken, row.external_location_id)).timeZone
  } catch (e) {
    const message = e instanceof ConnectorError ? e.message : 'Square could not be reached. Try again in a minute.'
    return { status: 502, error: message }
  }
  const connector = new SquareConnector({
    config: setup.config,
    fetchFn,
    session: { accessToken: tokens.accessToken, locationId: row.external_location_id, timeZone },
  })
  return { row, connector, tokens }
}
