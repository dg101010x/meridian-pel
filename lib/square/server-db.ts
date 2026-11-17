// Server only. (The `server-only` package is not installed in this repo, so this is a convention, not enforced.)
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { ConfigError, type SquareEnv } from './config'
import { decryptSecret, encryptSecret } from './crypto'
import { SquareError } from './client'
import { refreshAccessToken } from './oauth'

export type Connection = {
  id: string
  owner_id: string
  env: SquareEnv
  merchant_id: string
  location_id: string | null
  location_name: string | null
  currency: string | null
  status: 'active' | 'revoked' | 'error'
  writeback_confirmed_at: string | null
  last_sync_at: string | null
  sync_cursor: string | null
}

export class ReconnectRequired extends Error {
  constructor(message = 'Square connection needs to be reconnected') {
    super(message)
    this.name = 'ReconnectRequired'
  }
}

const REFRESH_WINDOW_MS = 24 * 60 * 60 * 1000

export function serviceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const missing = [!url && 'NEXT_PUBLIC_SUPABASE_URL', !key && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean) as string[]
  if (missing.length) throw new ConfigError(missing)
  return createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
}

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`Database error while ${what}${error?.message ? `: ${error.message}` : ''}`)
}

export async function upsertConnection(
  db: SupabaseClient,
  input: { ownerId: string; env: SquareEnv; merchantId: string; locationId: string | null; locationName: string | null; currency: string | null },
): Promise<Connection> {
  const { data, error } = await db
    .from('sq_connections')
    .upsert(
      {
        owner_id: input.ownerId,
        env: input.env,
        merchant_id: input.merchantId,
        location_id: input.locationId,
        location_name: input.locationName,
        currency: input.currency,
        status: 'active',
      },
      { onConflict: 'owner_id,env,merchant_id' },
    )
    .select()
    .single()
  if (error || !data) fail('saving the connection', error)
  return data as Connection
}

export async function saveTokens(
  db: SupabaseClient,
  connectionId: string,
  t: { accessToken: string; refreshToken: string | null; expiresAt: Date | null; scopes: string[] },
): Promise<void> {
  const { error } = await db.from('sq_tokens').upsert(
    {
      connection_id: connectionId,
      access_ct: encryptSecret(t.accessToken),
      refresh_ct: t.refreshToken ? encryptSecret(t.refreshToken) : null,
      expires_at: t.expiresAt ? t.expiresAt.toISOString() : null,
      scopes: t.scopes.join(' '),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'connection_id' },
  )
  if (error) fail('saving tokens', error)
}

export async function getValidAccessToken(
  db: SupabaseClient,
  connectionId: string,
  opts: { env?: SquareEnv; now?: Date; fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ accessToken: string; connection: Connection }> {
  const { data: conn, error: connErr } = await db.from('sq_connections').select('*').eq('id', connectionId).maybeSingle()
  if (connErr) fail('loading the connection', connErr)
  if (!conn) throw new ReconnectRequired('Connection not found')
  const connection = conn as Connection
  if (connection.status === 'revoked') throw new ReconnectRequired('Connection was revoked')

  const { data: tok, error: tokErr } = await db.from('sq_tokens').select('*').eq('connection_id', connectionId).maybeSingle()
  if (tokErr) fail('loading tokens', tokErr)
  if (!tok) throw new ReconnectRequired('No stored tokens')

  const env = opts.env ?? connection.env
  const now = opts.now ?? new Date()
  const accessToken = decryptSecret(tok.access_ct as string)
  const expiresAt = tok.expires_at ? new Date(tok.expires_at as string) : null

  if (!expiresAt || expiresAt.getTime() - now.getTime() > REFRESH_WINDOW_MS) return { accessToken, connection }

  if (!tok.refresh_ct) throw new ReconnectRequired('Access token is expiring and there is no refresh token')

  // Only one request refreshes at a time. The others wait for the new token instead of spending the refresh token twice.
  const lock = await takeRefreshLock(db, connectionId, now)
  if (lock === 'busy') return { accessToken: await waitForRefresh(db, connectionId, tok.updated_at as string, opts), connection }
  try {
    const fresh = await refreshAccessToken(env, decryptSecret(tok.refresh_ct as string), opts.fetchFn)
    await saveTokens(db, connectionId, {
      accessToken: fresh.accessToken,
      refreshToken: fresh.refreshToken ?? decryptSecret(tok.refresh_ct as string),
      expiresAt: fresh.expiresAt,
      scopes: fresh.scopes,
    })
    return { accessToken: fresh.accessToken, connection }
  } catch (e) {
    // Only a definite rejection (4xx, e.g. invalid_grant) means the seller must reconnect. Network errors,
    // 429 and 5xx are transient and surface as-is so a Square outage does not flag healthy connections.
    if (!(e instanceof SquareError) || e.status < 400 || e.status >= 500 || e.status === 429) throw e
    await db.from('sq_connections').update({ status: 'error' }).eq('id', connectionId)
    await logEvent(db, connectionId, 'token_refresh_failed', {}).catch(() => {})
    throw new ReconnectRequired('Token refresh failed')
  } finally {
    if (lock === 'held') await db.from('sq_tokens').update({ refresh_locked_until: UNLOCKED }).eq('connection_id', connectionId)
  }
}

const UNLOCKED = '-infinity'
const LOCK_MS = 30_000
const WAIT_STEP_MS = 500
const WAIT_STEPS = 20

/** Thrown when another request is refreshing the token and did not finish in time. Transient: try again. */
export class RefreshInProgress extends Error {
  constructor() {
    super('Another request is refreshing the Square token')
    this.name = 'RefreshInProgress'
  }
}

/**
 * 'held': this request holds the lock. 'busy': another request does. 'unsupported': the lock column is not there
 * yet (migration not applied), so refresh without a lock as before rather than break every sync.
 */
async function takeRefreshLock(db: SupabaseClient, connectionId: string, now: Date): Promise<'held' | 'busy' | 'unsupported'> {
  const { data, error } = await db
    .from('sq_tokens')
    .update({ refresh_locked_until: new Date(now.getTime() + LOCK_MS).toISOString() })
    .eq('connection_id', connectionId)
    .lt('refresh_locked_until', now.toISOString())
    .select('connection_id')
  if (error) return 'unsupported'
  return Array.isArray(data) && data.length > 0 ? 'held' : 'busy'
}

async function waitForRefresh(
  db: SupabaseClient,
  connectionId: string,
  seenUpdatedAt: string,
  opts: { sleep?: (ms: number) => Promise<void> },
): Promise<string> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let i = 0; i < WAIT_STEPS; i++) {
    await sleep(WAIT_STEP_MS)
    const { data } = await db.from('sq_tokens').select('*').eq('connection_id', connectionId).maybeSingle()
    if (data && data.updated_at !== seenUpdatedAt) return decryptSecret(data.access_ct as string)
  }
  throw new RefreshInProgress()
}

/** Deletes the connection; ON DELETE CASCADE removes tokens, sales, catalog, costs, results, proposals and events. */
export async function deleteConnection(db: SupabaseClient, connectionId: string): Promise<void> {
  const { error } = await db.from('sq_connections').delete().eq('id', connectionId)
  if (error) fail('deleting the connection', error)
}

export async function logEvent(db: SupabaseClient, connectionId: string, kind: string, detail: Record<string, unknown> = {}): Promise<void> {
  const { error } = await db.from('sq_events').insert({ connection_id: connectionId, kind, detail })
  if (error) fail('logging an event', error)
}
