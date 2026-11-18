// Everything the showcase displays, computed in the browser from the made-up sample in lib/demo.ts.
// No number on the page is typed in by hand: counts, estimates, ranges and forecasts all come from
// running the same public estimator the app uses (lib/stats) on the sample rows.

import type { SalesRow } from '@/lib/data/intake'
import { demoSalesRows } from '@/lib/demo'
import {
  MIN_DISTINCT_PRICES,
  MIN_OBSERVATIONS,
  MIN_PRICE_SPREAD,
  estimateElasticities,
  simpleOls,
  type ElasticityResult,
  type ProductElasticity,
} from '@/lib/stats/elasticity'
import { forecastDemand, type Forecast } from '@/lib/stats/forecast'
import { CHANGES_NEEDED, MIN_CHANGE, MIN_HOLD_DAYS, buildHistory, type PriceChange, type PriceHistory } from '@/lib/stats/price-history'

export { CHANGES_NEEDED, MIN_CHANGE, MIN_DISTINCT_PRICES, MIN_HOLD_DAYS, MIN_OBSERVATIONS, MIN_PRICE_SPREAD }

const Z95 = 1.96
const DAY_MS = 86_400_000
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)

export type Status = 'measured' | 'uncertain' | 'insufficient'
export const STATUS_LABEL: Record<Status, string> = {
  measured: 'Measured',
  uncertain: 'Uncertain',
  insufficient: 'Not enough data',
}

export type DayPoint = { date: string; price: number; units: number; brief: boolean }

export type Gate = { label: string; have: string; need: string; pass: boolean }

export type ProductInfo = {
  name: string
  /** The estimator's checks, each with what this product has against what it needs. */
  gates: Gate[]
  estimate: ProductElasticity
  status: Status
  /** One plain sentence on why the status is what it is. */
  reason: string
  history: PriceHistory
  days: DayPoint[]
  regular: PriceChange[]
  brief: PriceChange[]
  small: PriceChange[]
  currentPrice: number
  /** Units over the next 30 days at today's price, from lib/stats/forecast. */
  forecast: Forecast
}

export type Glance = {
  rows: number
  products: number
  days: number
  first: string
  last: string
  units: number
  revenue: number
  distinctPrices: number
  priceChanges: number
  changesCounted: number
  briefMoves: number
  briefDays: number
  measured: number
  unmeasurable: number
  hasCost: boolean
}

export type Sample = {
  rows: SalesRow[]
  result: ElasticityResult
  products: ProductInfo[]
  glance: Glance
  dates: string[]
}

function statusOf(p: ProductElasticity): Status {
  if (p.status === 'estimated') return 'measured'
  return p.status
}

/** Why a product got no answer, in words, using the same gates as the estimator. */
function reasonFor(p: ProductElasticity, h: PriceHistory): string {
  if (p.status !== 'insufficient') return p.note
  if (p.n < MIN_OBSERVATIONS) return p.note
  if (h.changes.length === 0) return 'The price never changed, so there is nothing to compare sales against.'
  const brief = h.changes.filter((c) => c.why_not === 'too_short').length
  const promos = h.runs.slice(0, -1).filter((r) => r.days < MIN_HOLD_DAYS).length
  if (brief > 0 && h.qualifying === 0) {
    return `The price only moved during ${promos} short promotion${promos === 1 ? '' : 's'} (${brief} moves, down and back up). Sales on promotion days jump for other reasons too, so these do not count as evidence.`
  }
  return `The price only took ${p.distinct_prices} different value${p.distinct_prices === 1 ? '' : 's'}. The model needs at least ${MIN_DISTINCT_PRICES} before it will draw a line, so it refuses rather than guess.`
}

function infoFor(name: string, rows: SalesRow[], estimate: ProductElasticity): ProductInfo {
  const own = rows.filter((r) => r.product === name).sort((a, b) => a.observed_on.localeCompare(b.observed_on))
  const history = buildHistory(own)
  // A run that is shorter than the hold period and is not the latest price is a short-lived dip.
  const briefRanges = history.runs
    .slice(0, -1)
    .filter((r) => r.days < MIN_HOLD_DAYS)
    .map((r) => [dayNumber(r.from), dayNumber(r.to)] as const)
  const days = own.map((r) => {
    const d = dayNumber(r.observed_on)
    return { date: r.observed_on, price: r.price, units: r.units, brief: briefRanges.some(([a, b]) => d >= a && d <= b) }
  })
  const last = history.runs[history.runs.length - 1]
  const logs = own.filter((r) => r.units > 0).map((r) => Math.log(r.price))
  const m = logs.reduce((a, v) => a + v, 0) / Math.max(1, logs.length)
  const spread = logs.length > 1 ? Math.sqrt(logs.reduce((a, v) => a + (v - m) ** 2, 0) / (logs.length - 1)) : 0
  const gates: Gate[] = [
    { label: 'Days with sales', have: String(estimate.n), need: `${MIN_OBSERVATIONS}+`, pass: estimate.n >= MIN_OBSERVATIONS },
    { label: 'Different prices', have: String(estimate.distinct_prices), need: `${MIN_DISTINCT_PRICES}+`, pass: estimate.distinct_prices >= MIN_DISTINCT_PRICES },
    {
      label: 'Price spread',
      have: `${(spread * 100).toFixed(1)}%`,
      need: `${Math.round(MIN_PRICE_SPREAD * 100)}%+`,
      pass: spread >= MIN_PRICE_SPREAD,
    },
    { label: 'Lasting price changes', have: String(history.qualifying), need: `${CHANGES_NEEDED}+`, pass: history.qualifying >= CHANGES_NEEDED },
  ]
  return {
    name,
    gates,
    estimate,
    status: statusOf(estimate),
    reason: reasonFor(estimate, history),
    history,
    days,
    regular: history.changes.filter((c) => c.counts),
    brief: history.changes.filter((c) => c.why_not === 'too_short'),
    small: history.changes.filter((c) => c.why_not === 'too_small'),
    currentPrice: last ? last.price : 0,
    forecast: forecastDemand(own),
  }
}

export function buildSample(rows: SalesRow[] = demoSalesRows()): Sample {
  const result = estimateElasticities(rows)
  // Products with an answer first (measured, then uncertain), then the refusals; biggest sellers first within each.
  const rank: Record<Status, number> = { measured: 0, uncertain: 1, insufficient: 2 }
  const products = result.products
    .map((p) => infoFor(p.product, rows, p))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank[a.p.status] - rank[b.p.status] || a.i - b.i)
    .map((x) => x.p)
  const dates = [...new Set(rows.map((r) => r.observed_on))].sort()
  const glance: Glance = {
    rows: rows.length,
    products: products.length,
    days: dates.length,
    first: dates[0] ?? '',
    last: dates[dates.length - 1] ?? '',
    units: rows.reduce((s, r) => s + r.units, 0),
    revenue: rows.reduce((s, r) => s + r.units * r.price, 0),
    distinctPrices: products.reduce((s, p) => s + new Set(p.days.map((d) => d.price.toPrecision(3))).size, 0),
    priceChanges: products.reduce((s, p) => s + p.history.changes.length, 0),
    changesCounted: products.reduce((s, p) => s + p.history.qualifying, 0),
    briefMoves: products.reduce((s, p) => s + p.brief.length, 0),
    briefDays: products.reduce((s, p) => s + p.days.filter((d) => d.brief).length, 0),
    measured: products.filter((p) => p.status !== 'insufficient').length,
    unmeasurable: products.filter((p) => p.status === 'insufficient').length,
    hasCost: rows.some((r) => Object.prototype.hasOwnProperty.call(r, 'cost')),
  }
  return { rows, result, products, glance, dates }
}

// ---------------------------------------------------------------------------------------------
// Try a price: what the measured range implies for the next 30 days at a new price.

export type Range = { mid: number; low: number; high: number }
export type PriceTrial = {
  pct: number
  newPrice: number
  units: Range
  revenue: Range
  /** Revenue change against keeping today's price, from the elasticity range alone. */
  revenueChange: Range
  baselineUnits: Range
  baselineRevenue: number
}

/** Units at a new price scale by (1 + change) ^ elasticity; takings by (1 + change) ^ (1 + elasticity). */
export function tryPrice(p: ProductInfo, pct: number): PriceTrial | null {
  const e = p.estimate
  if (p.status === 'insufficient' || e.elasticity === null || e.ci_low === null || e.ci_high === null) return null
  const step = 1 + pct / 100
  const base: Range =
    p.forecast.status === 'ok'
      ? { mid: p.forecast.units, low: p.forecast.low, high: p.forecast.high }
      : (() => {
          const perDay = e.avg_units
          return { mid: perDay * 30, low: perDay * 30, high: perDay * 30 }
        })()
  const f = (x: number) => Math.pow(step, x)
  const fLo = Math.min(f(e.ci_low), f(e.ci_high))
  const fHi = Math.max(f(e.ci_low), f(e.ci_high))
  const newPrice = p.currentPrice * step
  const units = { mid: base.mid * f(e.elasticity), low: base.low * fLo, high: base.high * fHi }
  const r = (x: number) => Math.pow(step, 1 + x) - 1
  const rc = [r(e.ci_low), r(e.ci_high)]
  return {
    pct,
    newPrice,
    units,
    revenue: { mid: units.mid * newPrice, low: units.low * newPrice, high: units.high * newPrice },
    revenueChange: { mid: r(e.elasticity), low: Math.min(...rc), high: Math.max(...rc) },
    baselineUnits: base,
    baselineRevenue: base.mid * p.currentPrice,
  }
}

// ---------------------------------------------------------------------------------------------
// How sure is the model: re-run on the first N days of the sample.

export type WindowFit = {
  days: number
  /** The raw line through the first N days, before the estimator's checks. Null if no line fits at all. */
  raw: { slope: number; low: number; high: number } | null
  /** What the estimator itself publishes for the first N days. */
  published: ProductElasticity | null
}

export function firstDays(rows: SalesRow[], dates: string[], n: number): SalesRow[] {
  const cutoff = dates[Math.min(n, dates.length) - 1]
  return cutoff ? rows.filter((r) => r.observed_on <= cutoff) : []
}

/** The estimator re-run on the first N days, for one product. This is what the slider calls live. */
export function publishedAt(rows: SalesRow[], dates: string[], n: number, product: string): ProductElasticity | null {
  const result = estimateElasticities(firstDays(rows, dates, n))
  return result.products.find((p) => p.product === product) ?? null
}

/** Raw fit and published result for every window length, for the narrowing chart. */
export function windowCurve(rows: SalesRow[], dates: string[], product: string, from = 14): WindowFit[] {
  const own = rows.filter((r) => r.product === product)
  const out: WindowFit[] = []
  for (let n = from; n <= dates.length; n++) {
    const cutoff = dates[n - 1]
    const sold = own.filter((r) => r.observed_on <= cutoff && r.units > 0)
    const fit = simpleOls(
      sold.map((r) => Math.log(r.price)),
      sold.map((r) => Math.log(r.units)),
    )
    const raw = fit ? { slope: fit.slope, low: fit.slope - Z95 * fit.se, high: fit.slope + Z95 * fit.se } : null
    const published = estimateElasticities(own.filter((r) => r.observed_on <= cutoff)).products[0] ?? null
    out.push({ days: n, raw, published })
  }
  return out
}

/** Products whose price moved for real at least once, so the narrowing chart has something to show. */
export function certaintyCandidates(s: Sample): ProductInfo[] {
  return s.products.filter((p) => p.history.qualifying > 0)
}

// ---------------------------------------------------------------------------------------------
// Formatting

export const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US')
export const fmtNum = (n: number, digits = 2) => n.toFixed(digits).replace('-', '−')
export const fmtPct = (x: number, digits = 0) => {
  const v = x * 100
  const r = Number(v.toFixed(digits))
  const s = Math.abs(r).toFixed(digits)
  return r > 0 ? `+${s}%` : r < 0 ? `−${s}%` : `${s}%`
}
export const fmtMoney = (n: number) => {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1)}k`
  return fmtInt(n)
}
export function fmtDate(iso: string): string {
  if (!iso) return ''
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
export const dayIndex = (dates: string[], iso: string) => dates.indexOf(iso)
