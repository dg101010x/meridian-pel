import { NextResponse, type NextRequest } from 'next/server'
import { decryptToken, verifyState } from '@/lib/connectors/crypto'
import { authoriseWithToken, CALLBACK_PATH, OAUTH_COOKIE, sealTokens, squareSetup } from '@/lib/connectors/server'
import { SquareConnector } from '@/lib/connectors/square'
import { saveConnection } from '@/lib/connectors/store'
import { ConnectorError, NOT_SET_UP } from '@/lib/connectors/types'
import { createAdminClient, createUserClient } from '@/lib/supabase-server'

// Square sends the seller back here with ?code&state (or ?error). We check the signed state against the nonce in
// the httpOnly cookie set by /start, act as the same signed-in user, exchange the code, and store the encrypted
// tokens. The owner always lands back on the Data page with one plain sentence.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const origin = request.nextUrl.origin
  const back = (businessId: string | null, message: string, ok = false) => {
    const url = new URL(businessId ? `/b/${encodeURIComponent(businessId)}/data` : '/dashboard', origin)
    url.searchParams.set(ok ? 'connected' : 'connect_error', ok ? 'square' : message)
    if (ok) url.searchParams.set('connect_message', message)
    const res = NextResponse.redirect(url, 303)
    res.cookies.set(OAUTH_COOKIE, '', { path: CALLBACK_PATH, maxAge: 0 })
    return res
  }

  const setup = squareSetup(origin)
  if (!setup) return back(null, NOT_SET_UP)

  const state = verifyState(params.get('state') ?? '', Date.now(), setup.key)
  if (!state) return back(null, 'That Square sign-in link had expired. Click Connect Square again.')
  if (params.get('error')) {
    // VERIFY: Square reports a seller's "Deny" as ?error=access_denied.
    return back(state.businessId, 'Square was not connected because access was not allowed.')
  }
  const code = params.get('code')
  if (!code) return back(state.businessId, 'Square did not send a sign-in code. Click Connect Square again.')

  let session: { n?: unknown; t?: unknown; c?: unknown }
  try {
    const sealed = request.cookies.get(OAUTH_COOKIE)?.value ?? ''
    session = JSON.parse(decryptToken(sealed, `oauth-cookie:${state.businessId}`, setup.key))
  } catch {
    return back(state.businessId, 'Finish connecting in the same browser you started in. Click Connect Square again.')
  }
  if (session.n !== state.nonce || typeof session.t !== 'string' || typeof session.c !== 'string') {
    return back(state.businessId, 'Finish connecting in the same browser you started in. Click Connect Square again.')
  }

  const supabase = createUserClient(session.t)
  const caller = await authoriseWithToken(supabase, session.t, state.businessId, { owner: true })
  if (caller instanceof Response || caller.userId !== state.userId) {
    return back(state.businessId, 'Sign in again as the owner of this business, then click Connect Square again.')
  }

  const connector = new SquareConnector({ config: setup.config })
  let saved: { ok: boolean }
  try {
    const tokens = await connector.exchangeCode(code)
    const location = await connector.primaryLocation(tokens.accessToken)
    saved = await saveConnection(createAdminClient(), supabase, {
      business_id: caller.business.id,
      provider: 'square',
      external_merchant_id: tokens.merchantId,
      external_location_id: location.id,
      ...sealTokens(tokens, caller.business.id, setup.key),
      scopes: tokens.scopes,
      consented_at: session.c,
      consented_by: caller.userId,
    })
  } catch (e) {
    return back(state.businessId, e instanceof ConnectorError ? e.message : 'Square could not be connected just now. Try again.')
  }
  if (!saved.ok) return back(state.businessId, 'Square said yes, but Meridian could not save the connection. Try again.')
  return back(state.businessId, 'Square is connected. Your sales are being read now.', true)
}
