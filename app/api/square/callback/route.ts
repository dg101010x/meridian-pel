import { exchangeCode, listLocations, revokeToken } from '@/lib/square/oauth'
import { logEvent, saveTokens, serviceClient, upsertConnection } from '@/lib/square/server-db'
import { notFoundUnlessEnabled } from '@/lib/square/http'
import { verifyState } from '@/lib/square/state'

// Where the browser lands after Square's consent screen. This is a plain navigation, so there is no bearer token:
// the signed state is the proof of who started the connection. Nothing secret ever goes into a redirect address.
function back(request: Request, query: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: new URL(`/connect?${query}`, request.url).toString(),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

function fail(request: Request, step: string, e: unknown): Response {
  // Only the step and the error's class name: error messages from upstream can echo request details.
  console.error('square callback failed at', step, e instanceof Error ? e.name : 'unknown')
  return back(request, 'error=failed')
}

export async function GET(request: Request) {
  const off = notFoundUnlessEnabled()
  if (off) return off

  const params = new URL(request.url).searchParams
  if (params.get('error')) return back(request, 'error=denied')

  const code = params.get('code')
  const state = verifyState(params.get('state') ?? '')
  if (!state) return back(request, 'error=state')
  if (!code) return back(request, 'error=failed')

  let tokens: Awaited<ReturnType<typeof exchangeCode>>
  try {
    tokens = await exchangeCode(state.env, code)
  } catch (e) {
    return fail(request, 'exchange', e)
  }

  let location: Awaited<ReturnType<typeof listLocations>>[number] | undefined
  try {
    const locations = await listLocations(state.env, tokens.accessToken)
    location = locations.find((l) => l.status?.toUpperCase() === 'ACTIVE')
  } catch (e) {
    return fail(request, 'locations', e)
  }
  if (!location) {
    // Nothing to connect to: do not keep a live token for a shop we cannot use.
    try {
      await revokeToken(state.env, tokens.accessToken)
    } catch {
      // Best effort.
    }
    return back(request, 'error=no_location')
  }

  try {
    const db = serviceClient()
    const connection = await upsertConnection(db, {
      ownerId: state.userId,
      env: state.env,
      merchantId: tokens.merchantId,
      locationId: location.id,
      locationName: location.name,
      currency: location.currency,
    })
    await saveTokens(db, connection.id, {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
    })
    await logEvent(db, connection.id, 'connected', {
      env: state.env,
      merchant_id: tokens.merchantId,
      location_id: location.id,
    })
  } catch (e) {
    return fail(request, 'store', e)
  }

  return back(request, 'connected=1')
}
