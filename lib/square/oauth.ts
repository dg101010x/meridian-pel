import { SQUARE_SCOPES, squareConfig, type SquareEnv } from './config'
import { SquareError, parseSquareErrors, squareFetch, type SquareFetchOpts } from './client'

export type OAuthTokens = {
  accessToken: string
  refreshToken: string | null
  expiresAt: Date | null
  merchantId: string
  scopes: string[]
}

export function buildAuthorizeUrl(env: SquareEnv, state: string): string {
  const cfg = squareConfig(env)
  const q = new URLSearchParams({
    client_id: cfg.applicationId,
    scope: SQUARE_SCOPES.join(' '),
    session: 'false',
    state,
    redirect_uri: cfg.redirectUri,
  })
  return `${cfg.authorizeBase}/oauth2/authorize?${q.toString()}`
}

async function postJson(url: string, body: unknown, headers: Record<string, string>, fetchFn: typeof fetch) {
  let res: Response
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  } catch {
    throw new SquareError(0, [{ code: 'NETWORK_ERROR', detail: 'Could not reach Square' }])
  }
  const text = await res.text()
  let parsed: unknown = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) throw new SquareError(res.status, parseSquareErrors(parsed))
  return parsed as Record<string, unknown>
}

function toTokens(json: Record<string, unknown>): OAuthTokens {
  const access = json.access_token
  const merchant = json.merchant_id
  if (typeof access !== 'string' || !access || typeof merchant !== 'string' || !merchant) {
    throw new SquareError(502, [{ code: 'BAD_TOKEN_RESPONSE', detail: 'Square returned an unexpected token response' }])
  }
  const exp = typeof json.expires_at === 'string' ? new Date(json.expires_at) : null
  // UNVERIFIED: the ObtainToken response is not documented to echo granted scopes. If absent we report the scopes
  // we requested (the consent screen is all-or-nothing), which should be confirmed against a real sandbox response.
  const scopes =
    typeof json.scope === 'string' ? json.scope.split(/\s+/).filter(Boolean) : Array.isArray(json.scopes) ? (json.scopes as string[]) : [...SQUARE_SCOPES]
  return {
    accessToken: access,
    refreshToken: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : null,
    expiresAt: exp && !Number.isNaN(exp.getTime()) ? exp : null,
    merchantId: merchant,
    scopes,
  }
}

export async function exchangeCode(env: SquareEnv, code: string, fetchFn: typeof fetch = fetch): Promise<OAuthTokens> {
  const cfg = squareConfig(env)
  const json = await postJson(
    `${cfg.apiBase}/oauth2/token`,
    {
      client_id: cfg.applicationId,
      client_secret: cfg.applicationSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: cfg.redirectUri,
    },
    {},
    fetchFn,
  )
  return toTokens(json)
}

export async function refreshAccessToken(env: SquareEnv, refreshToken: string, fetchFn: typeof fetch = fetch): Promise<OAuthTokens> {
  const cfg = squareConfig(env)
  const json = await postJson(
    `${cfg.apiBase}/oauth2/token`,
    {
      client_id: cfg.applicationId,
      client_secret: cfg.applicationSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    },
    {},
    fetchFn,
  )
  return toTokens(json)
}

/**
 * Revokes an access token (which ends the whole authorization). Per Square's documented RevokeToken format the
 * request is authorized with `Authorization: Client <application secret>` (not Bearer). Not verified against the
 * live API in this PR; confirm in the sandbox.
 */
export async function revokeToken(env: SquareEnv, accessToken: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const cfg = squareConfig(env)
  await postJson(
    `${cfg.apiBase}/oauth2/revoke`,
    { client_id: cfg.applicationId, access_token: accessToken },
    { Authorization: `Client ${cfg.applicationSecret}` },
    fetchFn,
  )
}

export type SquareLocation = { id: string; name: string; status: string; currency: string; businessName?: string; timezone?: string }

export async function listLocations(env: SquareEnv, accessToken: string, opts?: SquareFetchOpts): Promise<SquareLocation[]> {
  const res = await squareFetch<{ locations?: Record<string, unknown>[] }>(env, accessToken, '/v2/locations', {}, opts)
  return (res.locations ?? []).map((l) => ({
    id: String(l.id),
    name: String(l.name ?? ''),
    status: String(l.status ?? ''),
    currency: String(l.currency ?? ''),
    ...(typeof l.business_name === 'string' ? { businessName: l.business_name } : {}),
    // UNVERIFIED: Location.timezone is assumed to be an IANA zone name (e.g. America/Los_Angeles).
    ...(typeof l.timezone === 'string' && l.timezone ? { timezone: l.timezone } : {}),
  }))
}
