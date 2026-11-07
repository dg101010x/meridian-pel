// Local-day helpers. A "day" is a YYYY-MM-DD string in the location's IANA timezone.

const formatters = new Map<string, Intl.DateTimeFormat | null>()

function formatter(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone)
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    } catch {
      f = null // invalid zone name
    }
    formatters.set(timezone, f)
  }
  return f ?? formatter('UTC')
}

/** True when `timezone` is an IANA zone the runtime understands. */
export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}

function parts(ms: number, timezone: string) {
  const out: Record<string, number> = {}
  for (const p of formatter(timezone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value)
  }
  return out
}

/** Offset of the zone from UTC at a given instant, in ms (east positive). */
export function tzOffsetMs(ms: number, timezone: string): number {
  const p = parts(ms, timezone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

/** The local calendar day (YYYY-MM-DD) of an instant in the zone; falls back to UTC for an invalid zone. */
export function localDay(instant: string | number | Date, timezone: string): string | null {
  const ms = instant instanceof Date ? instant.getTime() : typeof instant === 'number' ? instant : Date.parse(instant)
  if (!Number.isFinite(ms)) return null
  const p = parts(ms, timezone)
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** The instant at which a local day begins (00:00 local) in the zone. */
export function localDayStart(day: string, timezone: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  const wall = Date.UTC(y, m - 1, d)
  const first = wall - tzOffsetMs(wall, timezone)
  return new Date(wall - tzOffsetMs(first, timezone))
}
