import { notFoundUnlessEnabled } from '@/lib/square/http'
import { serviceClient } from '@/lib/square/server-db'
import { SIGNATURE_HEADER, handleEvent, verifySignature } from '@/lib/square/webhook'

// Square calls this, not a browser, so there is no user session: the signature is the only credential.
// Needs SQUARE_WEBHOOK_SIGNATURE_KEY and SQUARE_WEBHOOK_URL (the exact URL registered in the Square console).
export async function POST(request: Request) {
  const off = notFoundUnlessEnabled()
  if (off) return off

  const key = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY
  const url = process.env.SQUARE_WEBHOOK_URL
  if (!key || !url) {
    console.error('square webhook is not configured')
    return new Response(null, { status: 503 })
  }

  const rawBody = await request.text()
  if (!verifySignature({ rawBody, header: request.headers.get(SIGNATURE_HEADER), url, key })) {
    return new Response(null, { status: 401 })
  }

  let event: unknown
  try {
    event = JSON.parse(rawBody)
  } catch {
    return new Response(null, { status: 400 })
  }

  try {
    const outcome = await handleEvent(serviceClient(), event)
    return Response.json({ ok: true, handled: outcome.handled }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    // A 500 makes Square retry, which is what we want for a transient database error.
    console.error('square webhook failed', e instanceof Error ? e.name : 'unknown')
    return new Response(null, { status: 500 })
  }
}
