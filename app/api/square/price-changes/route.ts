import { SquareError } from '@/lib/square/client'
import { userFromRequest } from '@/lib/square/auth'
import { writebackEnabled } from '@/lib/square/config'
import { jsonError, notFoundUnlessEnabled } from '@/lib/square/http'
import { REFUSAL_TEXT, approvePriceChange } from '@/lib/square/price-changes'
import { ReconnectRequired, serviceClient } from '@/lib/square/server-db'

export const maxDuration = 30

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NO_STORE = { 'Cache-Control': 'no-store' }

/** Whether the price write-back is switched on, so the page knows to offer Approve. */
export async function GET() {
  const off = notFoundUnlessEnabled()
  if (off) return off
  return Response.json({ enabled: writebackEnabled() }, { headers: NO_STORE })
}

/**
 * Approve one price idea and write it to Square. The body names the idea (`recId`) from the latest result; the
 * price itself is read from that stored result on the server. A connection that is not the caller's, or does not
 * exist, is the same 404.
 */
export async function POST(request: Request) {
  const off = notFoundUnlessEnabled()
  if (off) return off
  if (!writebackEnabled()) return jsonError(403, 'Changing prices in Square is not switched on yet.')

  const user = await userFromRequest(request)
  if (!user) return jsonError(401, 'Sign in again to continue.')

  let body: { connectionId?: unknown; recId?: unknown; confirm?: unknown }
  try {
    body = await request.json()
  } catch {
    return jsonError(400, 'Send a JSON body.')
  }
  const id = body?.connectionId
  const recId = body?.recId
  if (typeof id !== 'string' || !UUID.test(id)) return jsonError(400, 'Send a connectionId.')
  if (typeof recId !== 'string' || !recId || recId.length > 200) return jsonError(400, 'Send a recId.')

  try {
    const db = serviceClient()
    const { data: row, error } = await db
      .from('sq_connections')
      .select('id, owner_id')
      .eq('id', id)
      .maybeSingle<{ id: string; owner_id: string }>()
    if (error) {
      console.error('square price change lookup failed')
      return jsonError(500, 'Something went wrong. Try again in a moment.')
    }
    if (!row || row.owner_id !== user.userId) return jsonError(404, 'We could not find that connection.')

    const out = await approvePriceChange(db, { connectionId: row.id, userId: user.userId, recId, confirm: body.confirm === true })
    if (!out.ok) {
      return Response.json({ error: REFUSAL_TEXT[out.reason], reason: out.reason }, { status: 409, headers: NO_STORE })
    }
    return Response.json(out, { headers: NO_STORE })
  } catch (e) {
    if (e instanceof ReconnectRequired) return Response.json({ error: 'reconnect', reason: 'reconnect' }, { status: 409, headers: NO_STORE })
    console.error('square price change failed', e instanceof Error ? e.name : 'unknown')
    if (e instanceof SquareError) return jsonError(502, 'Square did not answer as expected. Refresh to check the price before trying again.')
    return jsonError(502, 'We could not finish the change. Try again in a moment.')
  }
}
