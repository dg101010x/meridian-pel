import { SquareError } from '@/lib/square/client'
import { userFromRequest } from '@/lib/square/auth'
import { runEstimate, type EstimateOutcome } from '@/lib/square/estimate'
import { jsonError, notFoundUnlessEnabled } from '@/lib/square/http'
import { ReconnectRequired, serviceClient } from '@/lib/square/server-db'
import { syncConnection } from '@/lib/square/sync'

export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Sync a few days of sales per call. The browser calls again until `done`, then the engine runs once.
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
  const id = body?.connectionId
  if (typeof id !== 'string' || !UUID.test(id)) return jsonError(400, 'Send a connectionId.')

  try {
    const db = serviceClient()
    const { data: row, error } = await db
      .from('sq_connections')
      .select('id, owner_id')
      .eq('id', id)
      .maybeSingle<{ id: string; owner_id: string }>()
    if (error) {
      console.error('square sync lookup failed')
      return jsonError(500, 'Something went wrong. Try again in a moment.')
    }
    if (!row || row.owner_id !== user.userId) return jsonError(404, 'We could not find that connection.')

    const progress = await syncConnection(db, row.id, { maxChunks: 3 })
    let estimate: { ok: boolean; reason?: string } | undefined
    if (progress.done) {
      let outcome: EstimateOutcome
      try {
        outcome = await runEstimate(db, row.id)
      } catch {
        outcome = { ok: false, reason: 'engine_failed' }
      }
      estimate = outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason }
    }
    return Response.json(
      {
        done: progress.done,
        throughDay: progress.throughDay,
        daysWritten: progress.daysWritten,
        ...(estimate ? { estimate } : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (e) {
    if (e instanceof ReconnectRequired) return Response.json({ error: 'reconnect' }, { status: 409, headers: { 'Cache-Control': 'no-store' } })
    console.error('square sync failed', e instanceof Error ? e.name : 'unknown')
    if (e instanceof SquareError) return jsonError(502, 'Square did not answer as expected. Try again in a moment.')
    return jsonError(502, 'We could not finish syncing. Try again in a moment.')
  }
}
