import { connectEnabled } from './config'

/** Every Square route starts with this: a disabled feature answers 404 as if it did not exist. */
export function notFoundUnlessEnabled(): Response | null {
  return connectEnabled() ? null : new Response(null, { status: 404 })
}

export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } })
}
