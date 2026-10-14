// A deliberately simple 30-day demand forecast: recent level plus a damped trend, with a range
// taken from how far past weeks strayed from that line. Needs real history; says so when it lacks it.

import type { SalesRow } from '../data/intake'

export const MIN_WEEKS = 6
export const HORIZON_DAYS = 30
const TREND_WEEKS = 12
const LEVEL_WEEKS = 4
const DAMPING = 0.5
const Z95 = 1.96

export type Forecast =
  | { status: 'ok'; units: number; low: number; high: number; horizon_days: number; weeks_used: number; trend_per_week: number; recent_weekly_avg: number }
  | { status: 'insufficient'; reason: string }

const DAY = 86_400_000
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY)

/** Total units per 7-day bucket, ending at the last date in the data. Empty weeks count as zero. */
export function weeklyTotals(rows: { observed_on: string; units: number }[]): number[] {
  if (!rows.length) return []
  const days = rows.map((r) => toDay(r.observed_on))
  const last = Math.max(...days)
  const first = Math.min(...days)
  const weeks = Math.floor((last - first + 1) / 7)
  const totals = new Array<number>(weeks).fill(0)
  rows.forEach((r, i) => {
    const w = weeks - 1 - Math.floor((last - days[i]) / 7)
    if (w >= 0) totals[w] += r.units
  })
  return totals
}

export function forecastDemand(rows: Pick<SalesRow, 'observed_on' | 'units'>[]): Forecast {
  const weekly = weeklyTotals(rows)
  if (weekly.length < MIN_WEEKS) {
    return { status: 'insufficient', reason: `Needs at least ${MIN_WEEKS} full weeks of sales; this has ${weekly.length}.` }
  }
  const recent = weekly.slice(-TREND_WEEKS)
  const xs = recent.map((_, i) => i)
  const mx = (recent.length - 1) / 2
  const my = recent.reduce((s, v) => s + v, 0) / recent.length
  let sxx = 0
  let sxy = 0
  for (const i of xs) {
    sxx += (i - mx) ** 2
    sxy += (i - mx) * (recent[i] - my)
  }
  const slope = sxy / sxx
  const resid = recent.map((v, i) => v - (my + slope * (i - mx)))
  const sigma = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, recent.length - 2))

  const level = weekly.slice(-LEVEL_WEEKS).reduce((s, v) => s + v, 0) / LEVEL_WEEKS
  const damped = slope * DAMPING
  const nWeeks = HORIZON_DAYS / 7
  // Average of weekly projections across the horizon, level + damped trend growing each week.
  let total = 0
  const steps = Math.ceil(nWeeks)
  for (let k = 1; k <= steps; k++) {
    const w = k <= nWeeks ? 1 : nWeeks - (k - 1)
    total += Math.max(0, level + damped * k) * w
  }
  const half = Z95 * sigma * Math.sqrt(nWeeks)
  return {
    status: 'ok',
    units: Math.round(total),
    low: Math.max(0, Math.round(total - half)),
    high: Math.round(total + half),
    horizon_days: HORIZON_DAYS,
    weeks_used: weekly.length,
    trend_per_week: Math.round(slope * 10) / 10,
    recent_weekly_avg: Math.round(level),
  }
}
