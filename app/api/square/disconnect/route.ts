import { userFromRequest } from '@/lib/square/auth'
import { jsonError, notFoundUnlessEnabled } from '@/lib/square/http'
import { revokeToken } from '@/lib/square/oauth'
import type { SquareEnv } from '@/lib/square/config'
import { deleteConnection, getValidAccessToken, logEvent, serviceClient } from '@/lib/square/server-db'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Disconnect: tell Square to stop the token, then delete the connection and everything stored for it.
// A connection that is not the caller's, or does not exist, is the same 404, so ids cannot be probed.
export async function POST(request: Request) {
  const off = notFoundUnlessEnabled()
  if (off) return off

  const user = await userFromRequest(request)
  if (!user) return jsonError(401, 'Sign in again to continue.')

  let body: { connectionId?: unknown }
  try {
    body = await request.json()
  } catch {
    return jsonError(400, 'Send a JSON body.')
  }
  const id = body.connectionId
  if (typeof id !== 'string' || !UUID.test(id)) return jsonError(400, 'Send a connectionId.')

  const db = serviceClient()
  const { data: row, error } = await db
    .from('sq_connections')
    .select('id, owner_id, env')
    .eq('id', id)
    .maybeSingle<{ id: string; owner_id: string; env: SquareEnv }>()
  if (error) {
    console.error('square disconnect lookup failed')
    return jsonError(500, 'Something went wrong. Try again in a moment.')
  }
  if (!row || row.owner_id !== user.userId) return jsonError(404, 'We could not find that connection.')

  let revoked = false
  try {
    const { accessToken } = await getValidAccessToken(db, row.id)
    await revokeToken(row.env, accessToken)
    revoked = true
  } catch {
    // The token may already be gone or unreadable. We still delete our side; the outcome is recorded below.
  }

  try {
    await logEvent(db, row.id, 'disconnected', { env: row.env, revoked_at_square: revoked })
  } catch {
    // The note is nice to have; never let it stop the deletion.
  }
  try {
    await deleteConnection(db, row.id)
  } catch (e) {
    console.error('square disconnect failed', e instanceof Error ? e.name : 'unknown')
    return jsonError(500, 'We could not finish disconnecting. Try again.')
  }
  return Response.json({ ok: true })
}
