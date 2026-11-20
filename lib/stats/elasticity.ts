// Price elasticity from a business's own sales history.
//
// Per product: ln(units) = a + e * ln(price) + error, one slope per product. The slope e is the
// elasticity: the % change in units for a 1% change in price. It is a correlation inside this
// business's own history, not an experiment -- a product that was discounted only before holidays
// will look more price-sensitive than it is. Results carry that caveat, and weak fits say so.
//
// Pooled: the same regression after removing each product's own average (the within estimator),
// with standard errors clustered by product, mirroring the original Python fit (legacy/src/panel_fit.py, removed after commit 280c7e9).

import type { SalesRow } from '../data/intake'
import type { EngineResult } from '../engine'
import { buildHistory } from './price-history'

const Z95 = 1.96

export const MIN_OBSERVATIONS = 12
export const MIN_DISTINCT_PRICES = 4
export const MIN_PRICE_SPREAD = 0.05 // sd of ln(price); about 5%

export type ElasticityStatus = 'estimated' | 'uncertain' | 'insufficient'

export type ProductElasticity = {
  product: string
  n: number
  distinct_prices: number
  price_min: number
  price_max: number
  avg_units: number
  revenue: number
  status: ElasticityStatus
  /** Price changes big enough and long enough to count as evidence (see price-history.ts). Absent on older results. */
  changes_counted?: number
  changes_total?: number
  elasticity: number | null
  ci_low: number | null
  ci_high: number | null
  r2: number | null
  note: string
}

export type PooledElasticity = {
  products: number
  n: number
  elasticity: number
  ci_low: number
  ci_high: number
} | null

export type ElasticityResult = {
  products: ProductElasticity[]
  pooled: PooledElasticity
  zero_unit_rows_skipped: number
  caveat: string
  /** Added by the upload route when the LAEE engine is connected. */
  engine?: EngineResult
  engine_error?: string
}

export const CAVEAT =
  'These come from how your own sales moved when your prices moved. Other things that changed at the same time, such as holidays, promotions or competitors, are not separated out.'

type Fit = { slope: number; se: number; r2: number }

/** OLS of y on x with an intercept and heteroskedasticity-robust (HC1) standard error. */
export function simpleOls(x: number[], y: number[]): Fit | null {
  const n = x.length
  if (n < 3) return null
  const mx = mean(x)
  const my = mean(y)
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2
    sxy += (x[i] - mx) * (y[i] - my)
    syy += (y[i] - my) ** 2
  }
  if (sxx < 1e-12) return null
  const slope = sxy / sxx
  let meat = 0
  let sse = 0
  for (let i = 0; i < n; i++) {
    const resid = y[i] - my - slope * (x[i] - mx)
    sse += resid ** 2
    meat += (x[i] - mx) ** 2 * resid ** 2
  }
  const hc1 = n / (n - 2)
  const se = Math.sqrt((hc1 * meat) / sxx ** 2)
  const r2 = syy > 1e-12 ? 1 - sse / syy : 0
  return { slope, se, r2 }
}

export function estimateElasticities(rows: SalesRow[]): ElasticityResult {
  const byProduct = new Map<string, { name: string; rows: SalesRow[] }>()
  for (const r of rows) {
    const key = r.product.toLowerCase()
    const g = byProduct.get(key)
    if (g) g.rows.push(r)
    else byProduct.set(key, { name: r.product, rows: [r] })
  }

  let zeroSkipped = 0
  const products: ProductElasticity[] = []
  const pooledX: number[] = []
  const pooledY: number[] = []
  const pooledG: number[] = []

  let gi = 0
  for (const { name, rows: pr } of byProduct.values()) {
    const sold = pr.filter((r) => r.units > 0)
    zeroSkipped += pr.length - sold.length
    const prices = sold.map((r) => r.price)
    const distinct = new Set(prices.map((p) => p.toPrecision(3))).size
    const history = buildHistory(pr)
    const base = {
      changes_counted: history.qualifying,
      changes_total: history.changes.length,
      product: name,
      n: sold.length,
      distinct_prices: distinct,
      price_min: prices.length ? Math.min(...prices) : 0,
      price_max: prices.length ? Math.max(...prices) : 0,
      avg_units: sold.length ? mean(sold.map((r) => r.units)) : 0,
      revenue: sold.reduce((s, r) => s + r.price * r.units, 0),
    }
    const lx = sold.map((r) => Math.log(r.price))
    const ly = sold.map((r) => Math.log(r.units))
    const spread = lx.length > 1 ? sd(lx) : 0

    const insufficient = (note: string): ProductElasticity => ({
      ...base,
      status: 'insufficient',
      elasticity: null,
      ci_low: null,
      ci_high: null,
      r2: null,
      note,
    })

    if (sold.length < MIN_OBSERVATIONS) {
      products.push(insufficient(`Only ${sold.length} days with sales; at least ${MIN_OBSERVATIONS} are needed.`))
      continue
    }
    if (distinct < MIN_DISTINCT_PRICES || spread < MIN_PRICE_SPREAD) {
      products.push(
        insufficient(`The price barely changed (${distinct} different price${distinct === 1 ? '' : 's'}), so there is nothing to measure.`),
      )
      continue
    }
    const fit = simpleOls(lx, ly)
    if (!fit) {
      products.push(insufficient('The price did not vary enough to fit a line.'))
      continue
    }

    const ci_low = fit.slope - Z95 * fit.se
    const ci_high = fit.slope + Z95 * fit.se
    const spans = ci_low <= 0 && ci_high >= 0
    const wide = ci_high - ci_low > 1.5
    let status: ElasticityStatus = 'estimated'
    let note = 'Measured from your own price changes.'
    if (fit.slope > 0) {
      status = 'uncertain'
      note = 'Sales went up when the price went up. That usually means something else was moving too, so treat this as unreliable.'
    } else if (spans) {
      status = 'uncertain'
      note = 'The range includes zero, so these sales may not react to price at all.'
    } else if (wide) {
      status = 'uncertain'
      note = 'The range is wide, so the true value could be quite different.'
    }
    products.push({ ...base, status, elasticity: fit.slope, ci_low, ci_high, r2: fit.r2, note })

    const mx = mean(lx)
    const my = mean(ly)
    lx.forEach((x, i) => {
      pooledX.push(x - mx)
      pooledY.push(ly[i] - my)
      pooledG.push(gi)
    })
    gi++
  }

  products.sort((a, b) => b.revenue - a.revenue)
  return { products, pooled: pooled(pooledX, pooledY, pooledG), zero_unit_rows_skipped: zeroSkipped, caveat: CAVEAT }
}

/** Slope on already-demeaned data with cluster-robust SE (CR1); needs at least 3 clusters. */
function pooled(x: number[], y: number[], g: number[]): PooledElasticity {
  const clusters = new Set(g).size
  if (clusters < 3) return null
  let sxx = 0
  let sxy = 0
  for (let i = 0; i < x.length; i++) {
    sxx += x[i] * x[i]
    sxy += x[i] * y[i]
  }
  if (sxx < 1e-12) return null
  const slope = sxy / sxx
  const scores = new Map<number, number>()
  for (let i = 0; i < x.length; i++) {
    scores.set(g[i], (scores.get(g[i]) ?? 0) + x[i] * (y[i] - slope * x[i]))
  }
  let meat = 0
  for (const s of scores.values()) meat += s * s
  const n = x.length
  const cr1 = (clusters / (clusters - 1)) * ((n - 1) / (n - 2))
  const se = Math.sqrt((cr1 * meat) / sxx ** 2)
  return { products: clusters, n, elasticity: slope, ci_low: slope - Z95 * se, ci_high: slope + Z95 * se }
}

/** Plain-language read of one elasticity, e.g. "A 10% price rise: about 9% fewer units". */
export function describe(elasticity: number): string {
  const pct = Math.abs(elasticity) * 10
  const rounded = pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10
  if (elasticity < 0) return `A 10% price rise goes with about ${rounded}% fewer units sold.`
  return `A 10% price rise goes with about ${rounded}% more units sold, which is unlikely to be a real effect.`
}

function mean(a: number[]) {
  return a.reduce((s, v) => s + v, 0) / a.length
}
function sd(a: number[]) {
  const m = mean(a)
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1))
}
