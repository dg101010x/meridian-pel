import { NextResponse, type NextRequest } from 'next/server'
import { encryptToken, randomNonce, signState } from '@/lib/connectors/crypto'
import { authorise, CALLBACK_PATH, fail, notSetUp, OAUTH_COOKIE, squareSetup } from '@/lib/connectors/server'
import { SquareConnector } from '@/lib/connectors/square'

const STATE_TTL_MS = 10 * 60 * 1000

// POST { businessId } with the user's bearer token. Answers { url } for the browser to open. The browser cannot
// send a bearer header on a redirect, so the session needed by the callback travels in a short-lived,
// encrypted, httpOnly cookie scoped to the callback path, alongside a nonce the signed state must match.
export async function POST(request: NextRequest) {
  const setup = squareSetup(request.nextUrl.origin)
  if (!setup) return notSetUp()

  let body: { businessId?: unknown }
  try {
    body = await request.json()
  } catch {
    return fail(400, 'Send a JSON body.')
  }
  const caller = await authorise(request, body.businessId, { owner: true })
  if (caller instanceof Response) return caller

  const nonce = randomNonce()
  const state = signState({ userId: caller.userId, businessId: caller.business.id, nonce, expiresAt: Date.now() + STATE_TTL_MS }, setup.key)
  const cookie = encryptToken(JSON.stringify({ n: nonce, t: caller.token }), `oauth-cookie:${caller.business.id}`, setup.key)
  const url = new SquareConnector({ config: setup.config }).authorizeUrl(state)

  const res = NextResponse.json({ url })
  res.cookies.set(OAUTH_COOKIE, cookie, {
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    sameSite: 'lax', // sent on Square's top-level redirect back to us
    path: CALLBACK_PATH,
    maxAge: STATE_TTL_MS / 1000,
  })
  return res
}
