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

// ---- The shop page -------------------------------------------------------------------------------------

export type ShopConnection = ConnectionRow & { sync_cursor: string | null }

/** "Synced through Nov 3, 2026" from the sync cursor (a day), else the last sync time, else "Not synced yet". */
export function freshnessText(c: Pick<ShopConnection, 'sync_cursor' | 'last_sync_at'>): string {
  if (c.sync_cursor && /^\d{4}-\d{2}-\d{2}/.test(c.sync_cursor)) return `Synced through ${formatDate(c.sync_cursor)}`
  if (c.last_sync_at) return `Last synced ${formatDate(c.last_sync_at)}`
  return 'Not synced yet'
}

export const NOT_ENOUGH_DATA = 'We need about 8 weeks of sales to say anything. Check back once your shop has sold for a while.'

export const ESTIMATE_PROBLEMS: Record<string, string> = {
  not_enough_data: NOT_ENOUGH_DATA,
  engine_not_configured: 'The price engine is not switched on for this app yet, so there are no price ideas to show.',
  engine_failed: 'Your sales were read, but the price engine did not answer. Try Sync now again in a moment.',
}

export function estimateProblem(reason: string | undefined): string {
  return (reason && ESTIMATE_PROBLEMS[reason]) || ESTIMATE_PROBLEMS.engine_failed
}

export const EMPTY_STATE = 'Sync your sales to see price ideas'

export type SyncState =
  | { phase: 'idle' }
  | { phase: 'running'; through: string | null }
  | { phase: 'reconnect' }
  | { phase: 'error'; message: string }

export function progressText(through: string | null): string {
  return through ? `Reading sales through ${formatDate(through)}...` : 'Reading your sales...'
}
