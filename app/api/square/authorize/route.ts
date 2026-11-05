import { ConfigError, type SquareEnv } from '@/lib/square/config'
import { userFromRequest } from '@/lib/square/auth'
import { jsonError, notFoundUnlessEnabled } from '@/lib/square/http'
import { buildAuthorizeUrl } from '@/lib/square/oauth'
import { signState } from '@/lib/square/state'

// Step 1 of connecting a shop: the signed-in browser asks for the Square sign-in address. The address carries a
// signed, short-lived "state" tied to this user, because Square sends the browser back without our bearer token.
export async function POST(request: Request) {
  const off = notFoundUnlessEnabled()
  if (off) return off

  const user = await userFromRequest(request)
  if (!user) return jsonError(401, 'Sign in again to continue.')

  let body: { env?: unknown }
  try {
    body = await request.json()
  } catch {
    return jsonError(400, 'Send a JSON body.')
  }
  const env = body.env
  if (env !== 'sandbox' && env !== 'production') return jsonError(400, 'Choose sandbox or production.')

  try {
    const url = buildAuthorizeUrl(env as SquareEnv, signState({ userId: user.userId, env }))
    return Response.json({ url })
  } catch (e) {
    if (e instanceof ConfigError) return jsonError(503, 'Square is not configured for this environment yet.')
    console.error('square authorize failed', e instanceof Error ? e.name : 'unknown')
    return jsonError(500, 'Something went wrong. Try again in a moment.')
  }
}
