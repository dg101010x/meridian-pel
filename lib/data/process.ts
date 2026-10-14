// Server-side checks on rows a client sends, and the computation that turns stored rows into results.

import { MAX_ROWS, type InventoryRow, type SalesRow } from './intake'
import type { DataResults } from '../insights/data'
import { estimateElasticities } from '../stats/elasticity'
import { forecastDemand } from '../stats/forecast'
import { analyseInventory } from '../stats/inventory'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function validDate(s: unknown): s is string {
  return typeof s === 'string' && ISO_DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
}
function validName(s: unknown): s is string {
  return typeof s === 'string' && s.trim().length > 0 && s.length <= 200
}
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export type RowCheck<T> = { ok: true; rows: T[] } | { ok: false; error: string }

const BAD_ROWS = 'Some rows are not in the expected shape. Upload the file again.'

export function checkSalesRows(input: unknown): RowCheck<SalesRow> {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: 'No rows were sent.' }
  if (input.length > MAX_ROWS) return { ok: false, error: `That file has more than ${MAX_ROWS} product-days. Split it by date range.` }
  const rows: SalesRow[] = []
  for (const r of input) {
    if (!r || !validName(r.product) || !validDate(r.observed_on) || !finite(r.price) || r.price <= 0 || !finite(r.units) || r.units < 0) {
      return { ok: false, error: BAD_ROWS }
    }
    rows.push({ product: r.product.trim(), observed_on: r.observed_on, price: r.price, units: r.units })
  }
  return { ok: true, rows }
}

export function checkInventoryRows(input: unknown): RowCheck<InventoryRow> {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: 'No rows were sent.' }
  if (input.length > MAX_ROWS) return { ok: false, error: `That file has more than ${MAX_ROWS} rows. Split it by date range.` }
  const rows: InventoryRow[] = []
  for (const r of input) {
    const reorderOk = r?.reorder_point === null || (finite(r?.reorder_point) && r.reorder_point >= 0)
    if (!r || !validName(r.product) || !validDate(r.observed_on) || !finite(r.stock_on_hand) || r.stock_on_hand < 0 || !reorderOk) {
      return { ok: false, error: BAD_ROWS }
    }
    rows.push({ product: r.product.trim(), observed_on: r.observed_on, stock_on_hand: r.stock_on_hand, reorder_point: r.reorder_point })
  }
  return { ok: true, rows }
}

export function computeResults(sales: SalesRow[] | null, stock: InventoryRow[] | null): DataResults {
  return {
    elasticity: sales?.length ? estimateElasticities(sales) : null,
    forecast: sales?.length ? forecastDemand(sales) : null,
    inventory: stock?.length ? analyseInventory(stock, sales ?? []) : null,
  }
}
