// Normalised till lines to the same product-day rows a CSV upload produces (lib/data/intake.ts normalizeSales):
// one row per product per shop-local day, product names matched case-insensitively, the first spelling kept.
// Differences from the CSV path, on purpose:
// - `price` is the posted (list) price, unit-weighted across the day, not revenue / units, so a discount does not
//   look like a price change to the elasticity fit. The discount is recorded in promo_flag and discount_pct.
// - Returned lines are never counted as units sold.

import { MAX_ROWS, type IntakeReport, type SalesRow } from '../data/intake'
import type { SaleLine } from './types'

export type ConnectorSalesRow = SalesRow & { promo_flag: boolean; discount_pct: number | null }

type Acc = { product: string; observed_on: string; units: number; listValue: number; chargedValue: number; discounted: boolean; firstList: number }

export function aggregateLines(lines: SaleLine[], maxRows = MAX_ROWS): { rows: ConnectorSalesRow[]; report: IntakeReport } {
  const merged = new Map<string, Acc>()
  let skippedRefunds = 0
  let skippedBadPrice = 0
  let used = 0
  for (const l of lines) {
    if (l.refunded) {
      skippedRefunds++
      continue
    }
    if (!(l.listPrice > 0) || !Number.isFinite(l.quantity) || l.quantity < 0 || !l.name.trim()) {
      skippedBadPrice++
      continue
    }
    used++
    const product = l.name.trim()
    const key = `${product.toLowerCase()}|${l.date}`
    const acc = merged.get(key) ?? { product, observed_on: l.date, units: 0, listValue: 0, chargedValue: 0, discounted: false, firstList: l.listPrice }
    acc.units += l.quantity
    acc.listValue += l.listPrice * l.quantity
    acc.chargedValue += l.unitPriceCharged * l.quantity
    acc.discounted ||= l.discounted
    merged.set(key, acc)
  }

  let rows: ConnectorSalesRow[] = [...merged.values()].map((a) => {
    const price = a.units > 0 ? a.listValue / a.units : a.firstList
    const share = a.listValue > 0 ? 1 - a.chargedValue / a.listValue : 0
    return {
      product: a.product,
      observed_on: a.observed_on,
      price: round(price, 6),
      units: round(a.units, 6),
      promo_flag: a.discounted,
      discount_pct: a.discounted ? round(Math.min(1, Math.max(0, share)), 6) : null,
    }
  })
  // Over the limit, the most recent product-days are kept.
  let dropped = 0
  if (rows.length > maxRows) {
    rows.sort((x, y) => (x.observed_on < y.observed_on ? 1 : x.observed_on > y.observed_on ? -1 : 0))
    dropped = rows.length - maxRows
    rows = rows.slice(0, maxRows)
  }
  rows.sort((x, y) => (x.observed_on === y.observed_on ? x.product.localeCompare(y.product) : x.observed_on < y.observed_on ? -1 : 1))

  const rejections = [
    ...(skippedRefunds ? [{ reason: 'returned items (not counted as sales)', count: skippedRefunds, example_row: 0 }] : []),
    ...(skippedBadPrice ? [{ reason: 'no posted price (free or custom items)', count: skippedBadPrice, example_row: 0 }] : []),
    ...(dropped ? [{ reason: `older days beyond the ${maxRows.toLocaleString('en-US')} product-day limit`, count: dropped, example_row: 0 }] : []),
  ]
  const dates = rows.map((r) => r.observed_on)
  const report: IntakeReport = {
    kind: 'sales',
    rows_read: lines.length,
    rows_kept: rows.length,
    rows_rejected: skippedRefunds + skippedBadPrice,
    rejections,
    date_from: dates[0] ?? null,
    date_to: dates[dates.length - 1] ?? null,
    products: new Set(rows.map((r) => r.product.toLowerCase())).size,
    duplicates_merged: used - (rows.length + dropped),
  }
  return { rows, report }
}

/** Keeps stored rows outside [from, to] and replaces the days inside with fresh ones (an incremental sync). */
export function mergeWindow<T extends { observed_on: string }>(existing: T[], fresh: T[], from: string, to: string, maxRows = MAX_ROWS): T[] {
  const kept = existing.filter((r) => r.observed_on < from || r.observed_on > to)
  const all = [...kept, ...fresh].sort((a, b) => (a.observed_on < b.observed_on ? -1 : a.observed_on > b.observed_on ? 1 : 0))
  return all.length > maxRows ? all.slice(all.length - maxRows) : all
}

function round(n: number, dp: number) {
  const f = 10 ** dp
  return Math.round(n * f) / f
}
