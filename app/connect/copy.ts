export const CONSENT_TEXT =
  'We read your sales totals per product and day, and your item prices, and nothing about your customers. ' +
  'We keep only those totals. Disconnecting deletes everything. In sandbox mode nothing real is read or changed.'

export type Banner = { tone: 'good' | 'warn'; text: string }

const ERRORS: Record<string, string> = {
  denied: 'Square was not connected. You said no on the Square page, so nothing was shared.',
  state: 'That sign-in link expired or did not match. Start the connection again from this page.',
  no_location: 'We could not find an active location on that Square account. Add one in Square, then try again.',
  failed: 'We could not finish connecting to Square. Nothing was saved. Try again in a moment.',
}

/** Maps the `?connected=1` / `?error=...` the callback redirects with to a calm message. Unknown codes show nothing misleading. */
export function bannerFor(params: { connected?: string | null; error?: string | null }): Banner | null {
  if (params.error) {
    return { tone: 'warn', text: ERRORS[params.error] ?? ERRORS.failed }
  }
  if (params.connected === '1') return { tone: 'good', text: 'Square is connected. Your shop is listed below.' }
  return null
}

export type ConnectionRow = {
  id: string
  env: 'sandbox' | 'production'
  location_name: string | null
  status: 'active' | 'revoked' | 'error'
  created_at: string
  last_sync_at: string | null
}

const STATUS: Record<ConnectionRow['status'], string> = {
  active: 'Connected',
  revoked: 'Access removed in Square. Reconnect to continue.',
  error: 'Needs attention. Reconnect to continue.',
}

export function statusText(status: ConnectionRow['status']): string {
  return STATUS[status] ?? STATUS.error
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'an unknown date'
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
}
