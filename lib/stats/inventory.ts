// Stock warnings: compare each product's latest count with how fast it has been selling.

import type { InventoryRow, SalesRow } from '../data/intake'

export const OVERSTOCK_DAYS = 60
export const LOW_STOCK_DAYS = 7
const RATE_WINDOW_DAYS = 28

export type StockFlag = 'out_of_stock' | 'low' | 'reorder' | 'overstock' | 'ok' | 'unknown'

export type StockItem = {
  product: string
  as_of: string
  stock_on_hand: number
  reorder_point: number | null
  daily_sales: number | null
  days_of_cover: number | null
  flag: StockFlag
}

export type InventoryResult = {
  items: StockItem[]
  counts: Record<StockFlag, number>
  sales_matched: number
}

const DAY = 86_400_000
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY)

export function analyseInventory(stock: InventoryRow[], sales: SalesRow[]): InventoryResult {
  const latest = new Map<string, InventoryRow>()
  for (const r of stock) {
    const k = r.product.toLowerCase()
    const prev = latest.get(k)
    if (!prev || r.observed_on >= prev.observed_on) latest.set(k, r)
  }

  const lastSale = sales.length ? Math.max(...sales.map((s) => toDay(s.observed_on))) : null
  const sold = new Map<string, number>()
  if (lastSale !== null) {
    for (const s of sales) {
      if (lastSale - toDay(s.observed_on) < RATE_WINDOW_DAYS) {
        const k = s.product.toLowerCase()
        sold.set(k, (sold.get(k) ?? 0) + s.units)
      }
    }
  }

  const counts: Record<StockFlag, number> = { out_of_stock: 0, low: 0, reorder: 0, overstock: 0, ok: 0, unknown: 0 }
  let matched = 0
  const items = [...latest.entries()].map(([k, r]): StockItem => {
    const hasSales = sold.has(k)
    if (hasSales) matched++
    const daily = hasSales ? (sold.get(k) as number) / RATE_WINDOW_DAYS : null
    const cover = daily && daily > 0 ? r.stock_on_hand / daily : null
    let flag: StockFlag = 'ok'
    if (r.stock_on_hand === 0) flag = 'out_of_stock'
    else if (r.reorder_point !== null && r.stock_on_hand <= r.reorder_point) flag = 'reorder'
    else if (cover !== null && cover < LOW_STOCK_DAYS) flag = 'low'
    else if (cover !== null && cover > OVERSTOCK_DAYS) flag = 'overstock'
    else if (cover === null && r.reorder_point === null) flag = 'unknown'
    counts[flag]++
    return {
      product: r.product,
      as_of: r.observed_on,
      stock_on_hand: r.stock_on_hand,
      reorder_point: r.reorder_point,
      daily_sales: daily === null ? null : Math.round(daily * 100) / 100,
      days_of_cover: cover === null ? null : Math.round(cover),
      flag,
    }
  })
  const order: Record<StockFlag, number> = { out_of_stock: 0, low: 1, reorder: 2, overstock: 3, unknown: 4, ok: 5 }
  items.sort((a, b) => order[a.flag] - order[b.flag] || (b.days_of_cover ?? 0) - (a.days_of_cover ?? 0))
  return { items, counts, sales_matched: matched }
}
