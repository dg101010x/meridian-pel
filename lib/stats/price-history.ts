// A product's price history, reduced to the question an owner can act on: which price changes were
// big enough, and lasted long enough, to count as evidence? The thresholds mirror the engine's
// (3% move, held 3 weeks, at least 3 such changes), so what this shows lines up with what the
// engine will accept. Promotions and one-week experiments do not count: both prices must hold.

export const MIN_CHANGE = 0.03
export const MIN_HOLD_DAYS = 21
export const CHANGES_NEEDED = 3
/** Daily prices within 1% of the run's first price are treated as the same price (revenue / units jitters). */
const SAME_PRICE = 0.01

export type HistoryRow = { observed_on: string; price: number; units: number }
export type PriceRun = { from: string; to: string; days: number; price: number; units: number }
export type WhyNot = 'too_small' | 'too_short'
export type PriceChange = { on: string; from_price: number; to_price: number; pct: number; counts: boolean; why_not?: WhyNot }
export type PriceHistory = {
  runs: PriceRun[]
  changes: PriceChange[]
  qualifying: number
  still_needed: number
  first: string | null
  last: string | null
  span_days: number
  price_min: number
  price_max: number
}

const DAY_MS = 86_400_000
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)

type Day = { date: string; day: number; price: number; units: number }

/** One row per date: units summed, price weighted by units (plain mean on days with no units). */
function perDay(rows: HistoryRow[]): Day[] {
  const byDate = new Map<string, { value: number; units: number; sum: number; n: number }>()
  for (const r of rows) {
    if (!(r.price > 0) || !Number.isFinite(r.price)) continue
    const g = byDate.get(r.observed_on) ?? { value: 0, units: 0, sum: 0, n: 0 }
    g.value += r.price * r.units
    g.units += r.units
    g.sum += r.price
    g.n += 1
    byDate.set(r.observed_on, g)
  }
  return [...byDate.entries()]
    .map(([date, g]) => ({ date, day: dayNumber(date), price: g.units > 0 ? g.value / g.units : g.sum / g.n, units: g.units }))
    .filter((d) => Number.isFinite(d.day))
    .sort((a, b) => a.day - b.day)
}

export function buildHistory(rows: HistoryRow[]): PriceHistory {
  const days = perDay(rows)
  const runs: PriceRun[] = []
  for (const d of days) {
    const run = runs[runs.length - 1]
    if (run && Math.abs(d.price - run.price) / run.price < SAME_PRICE) {
      run.to = d.date
      run.days = dayNumber(d.date) - dayNumber(run.from) + 1
      run.units += d.units
    } else {
      runs.push({ from: d.date, to: d.date, days: 1, price: d.price, units: d.units })
    }
  }

  const changes: PriceChange[] = []
  for (let i = 1; i < runs.length; i++) {
    const before = runs[i - 1]
    const after = runs[i]
    const pct = (after.price - before.price) / before.price
    const big = Math.abs(pct) >= MIN_CHANGE
    const held = before.days >= MIN_HOLD_DAYS && after.days >= MIN_HOLD_DAYS
    const counts = big && held
    changes.push({
      on: after.from,
      from_price: before.price,
      to_price: after.price,
      pct,
      counts,
      ...(counts ? {} : { why_not: (!big ? 'too_small' : 'too_short') as WhyNot }),
    })
  }

  const qualifying = changes.filter((c) => c.counts).length
  const prices = runs.map((r) => r.price)
  return {
    runs,
    changes,
    qualifying,
    still_needed: Math.max(0, CHANGES_NEEDED - qualifying),
    first: days[0]?.date ?? null,
    last: days[days.length - 1]?.date ?? null,
    span_days: days.length ? days[days.length - 1].day - days[0].day + 1 : 0,
    price_min: prices.length ? Math.min(...prices) : 0,
    price_max: prices.length ? Math.max(...prices) : 0,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** One plain sentence about what the history can and cannot support. */
export function explainHistory(h: PriceHistory): string {
  if (h.runs.length === 0) return 'There are no sales rows for this product.'
  if (h.changes.length === 0) {
    return `The price stayed at ${fmtPrice(h.runs[0].price)} the whole time, so there is nothing to compare. ${needText(h.still_needed)}`
  }
  const short = h.changes.filter((c) => c.why_not === 'too_short').length
  const small = h.changes.filter((c) => c.why_not === 'too_small').length
  const parts = [`The price changed ${plural(h.changes.length, 'time', 'times')}; ${h.qualifying} counted.`]
  if (short > 0) parts.push(`${plural(short, 'change was', 'changes were')} too brief (a price has to hold for ${MIN_HOLD_DAYS / 7} weeks).`)
  if (small > 0) parts.push(`${plural(small, 'change was', 'changes were')} under ${Math.round(MIN_CHANGE * 100)}%.`)
  parts.push(needText(h.still_needed))
  return parts.join(' ')
}

function needText(n: number): string {
  if (n === 0) return 'That is enough changes to measure.'
  return `${plural(n, 'more change', 'more changes')} of at least ${Math.round(MIN_CHANGE * 100)}%, each held for ${MIN_HOLD_DAYS / 7} weeks, would let us measure it.`
}

export function fmtPrice(p: number): string {
  return p >= 100 ? Math.round(p).toLocaleString('en-US') : (Math.round(p * 100) / 100).toString()
}
