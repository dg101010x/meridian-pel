// Which till lines a sync needs. First sync: a year of completed orders. Later syncs: orders changed since the
// last one (late refunds and edits included), then every completed order on the days they touch, so those days
// are rebuilt whole and replace what was stored for them.

import type { PosConnector, SaleLine } from './types'

export const FIRST_SYNC_DAYS = 365 // VERIFY: how far back Square lets SearchOrders read for a new connection.
export const MAX_PAGES = 40
/** The data_uploads filename that marks sales rows as coming from the Square sync, so a later sync may merge into them. */
export const SYNC_FILENAME = 'Square sync'
const OVERLAP_MS = 60 * 60 * 1000
const DAY_MS = 24 * 3600 * 1000

export type Collected = {
  lines: SaleLine[]
  /** Shop-local days the lines fully describe; null on a first sync (replace everything). */
  window: { from: string; to: string } | null
  /** False when the page limit stopped us early; the rest comes on the next sync. */
  complete: boolean
  /** What to save as last_synced_at. */
  syncedThrough: string
}

async function all(connector: PosConnector, since: string, until: string, by: 'updated' | 'closed', maxPages: number) {
  const lines: SaleLine[] = []
  let cursor: string | null = null
  for (let page = 0; page < maxPages; page++) {
    const res = await connector.fetchSales({ since, until, cursor, by })
    lines.push(...res.lines)
    cursor = res.cursor
    if (!cursor) return { lines, complete: true }
  }
  return { lines, complete: false }
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - DAY_MS).toISOString()
const dayAfterEnd = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 2 * DAY_MS).toISOString()

export async function collectSales(
  connector: PosConnector,
  { lastSyncedAt, now = new Date(), maxPages = MAX_PAGES }: { lastSyncedAt: string | null; now?: Date; maxPages?: number },
): Promise<Collected> {
  const until = now.toISOString()
  if (!lastSyncedAt) {
    const since = new Date(now.getTime() - FIRST_SYNC_DAYS * DAY_MS).toISOString()
    const got = await all(connector, since, until, 'closed', maxPages)
    return { lines: got.lines, window: null, complete: got.complete, syncedThrough: throughFor(got, until) }
  }

  const since = new Date(Date.parse(lastSyncedAt) - OVERLAP_MS).toISOString()
  const changed = await all(connector, since, until, 'updated', maxPages)
  const dates = changed.lines.map((l) => l.date).sort()
  if (dates.length === 0) return { lines: [], window: null, complete: changed.complete, syncedThrough: changed.complete ? until : lastSyncedAt }
  const from = dates[0]
  const to = dates[dates.length - 1]
  // A day either side in UTC covers any shop time zone; lines outside [from, to] are then dropped.
  const day = await all(connector, dayBefore(from), dayAfterEnd(to) < until ? dayAfterEnd(to) : until, 'closed', maxPages)
  const lines = day.lines.filter((l) => l.date >= from && l.date <= to)
  const complete = changed.complete && day.complete
  const lastDay = lines.map((l) => l.date).sort().pop() ?? to
  return { lines, window: { from, to: complete ? to : lastDay }, complete, syncedThrough: complete ? until : dayBefore(lastDay) }
}

/** On a stopped first sync, the next one starts a day before the last day read, so nothing is skipped. */
function throughFor(got: { lines: SaleLine[]; complete: boolean }, until: string): string {
  if (got.complete) return until
  const last = got.lines.map((l) => l.date).sort().pop()
  return last ? dayBefore(last) : until
}
