import { NextResponse, type NextRequest } from 'next/server'
import { authorise, fail, notSetUp, openSquare, squareSetup } from '@/lib/connectors/server'
import { loadConnection, updateConnection } from '@/lib/connectors/store'
import { createAdminClient } from '@/lib/supabase-server'

// POST { businessId } with the owner's bearer token. Revokes the token at Square, then forgets it here.
// Synced sales already stored stay until the owner deletes them or uploads a new file.
export async function POST(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params
  if (provider !== 'square') return fail(404, 'That connection is not available yet.')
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
  const admin = createAdminClient()

  const loaded = await loadConnection(admin, caller.supabase, caller.business.id, 'square')
  if (!loaded.ok) return fail(500, 'Could not read your Square connection.')
  if (!loaded.value || loaded.value.status === 'revoked') return NextResponse.json({ message: 'Square is not connected.' })

  let note = 'Square is disconnected.'
  const open = await openSquare(setup, admin, caller.supabase, caller.business.id)
  if ('error' in open) note = 'Square is disconnected here. To be sure, also remove Meridian under My Applications in your Square Dashboard.'
  else {
    try {
      await open.connector.revoke(open.tokens)
    } catch {
      note = 'Square is disconnected here. To be sure, also remove Meridian under My Applications in your Square Dashboard.'
    }
  }
  const saved = await updateConnection(admin, caller.supabase, caller.business.id, loaded.value.id, {
    status: 'revoked',
    access_token_enc: null,
    refresh_token_enc: null,
    token_expires_at: null,
    last_error: null,
  })
  if (!saved.ok) return fail(500, 'Could not finish disconnecting. Try again.')
  return NextResponse.json({ message: note })
}
