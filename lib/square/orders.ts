import { squareFetch, type SquareFetchOpts } from './client'
import type { SquareEnv } from './config'
import { localDay } from './time'

type Money = { amount?: number | string | null; currency?: string | null }

export type SquareLineItem = {
  uid?: string
  name?: string
  variation_name?: string
  /** Decimal string; whole numbers unless the item has a quantity unit. */
  quantity?: string
  catalog_object_id?: string
  /** UNVERIFIED enum: assumed 'ITEM' | 'CUSTOM_AMOUNT' | 'GIFT_CARD'. */
  item_type?: string
  base_price_money?: Money
  gross_sales_money?: Money
  total_discount_money?: Money
  total_money?: Money
}

/** UNVERIFIED shape: assumed `returns[].return_line_items[]`. */
export type SquareReturnLineItem = {
  name?: string
  variation_name?: string
  quantity?: string
  catalog_object_id?: string
  source_line_item_uid?: string
  base_price_money?: Money
}

export type SquareOrder = {
  id?: string
  location_id?: string
  created_at?: string
  updated_at?: string
  closed_at?: string
  state?: string
  line_items?: SquareLineItem[]
  returns?: { source_order_id?: string; return_line_items?: SquareReturnLineItem[] }[]
}

export type SalesDayRow = {
  day: string
  product_key: string
  product_name: string
  units: number
  price: number
  discount_pct: number | null
  promo_flag: boolean
}

/** Item name plus variation name, unless the variation is absent, 'Regular', or the same as the item name. */
export function displayName(name: string | undefined, variationName: string | undefined): string {
  const n = (name ?? '').trim() || 'Unnamed item'
  const v = (variationName ?? '').trim()
  if (!v || v.toLowerCase() === 'regular' || v.toLowerCase() === n.toLowerCase()) return n
  return `${n} - ${v}`
}

export const MAX_PAGES = 200
const PAGE_LIMIT = 500

/** Every COMPLETED order closed in [startAt, endAt) at one location, oldest first. */
export async function searchClosedOrders(
  env: SquareEnv,
  accessToken: string,
  locationId: string,
  range: { startAt: string; endAt: string },
  opts?: SquareFetchOpts,
): Promise<SquareOrder[]> {
  const orders: SquareOrder[] = []
  const seen = new Set<string>()
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new Error(`SearchOrders did not finish within ${MAX_PAGES} pages`)
    const res = await squareFetch<{ orders?: SquareOrder[]; cursor?: string }>(
      env,
      accessToken,
      '/v2/orders/search',
      {
        method: 'POST',
        idempotent: true,
        body: {
          location_ids: [locationId],
          ...(cursor ? { cursor } : {}),
          query: {
            filter: {
              state_filter: { states: ['COMPLETED'] },
              date_time_filter: { closed_at: { start_at: range.startAt, end_at: range.endAt } },
            },
            sort: { sort_field: 'CLOSED_AT', sort_order: 'ASC' },
          },
          limit: PAGE_LIMIT,
          return_entries: false,
        },
      },
      opts,
    )
    for (const o of res.orders ?? []) {
      if (o.id) {
        if (seen.has(o.id)) continue
        seen.add(o.id)
      }
      orders.push(o)
    }
    if (!res.cursor) break
    if (seenCursors.has(res.cursor)) throw new Error('SearchOrders returned a repeating cursor')
    seenCursors.add(res.cursor)
    cursor = res.cursor
  }
  return orders
}

function cents(m: Money | undefined): number | null {
  if (!m || m.amount === undefined || m.amount === null || m.amount === '') return null
  const n = Number(m.amount)
  return Number.isFinite(n) ? n : null
}

function qty(q: string | undefined): number | null {
  if (typeof q !== 'string' || !q.trim()) return null
  const n = Number(q)
  return Number.isFinite(n) && n > 0 ? n : null
}

function slug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return `custom:${s || 'unnamed'}`
}

const SKIPPED_TYPES = new Set(['CUSTOM_AMOUNT', 'GIFT_CARD'])

type Acc = {
  day: string
  key: string
  name: string
  soldUnits: number
  returnedUnits: number
  priceTimesUnits: number
  gross: number
  discount: number
}

const r = (n: number, dp: number) => {
  const f = 10 ** dp
  return Math.round(n * f + (n >= 0 ? 1e-9 : -1e-9)) / f
}

/** Pure: itemized sales (and returns) to one row per product per local day. */
export function aggregateOrders(orders: SquareOrder[], opts: { timezone: string }): SalesDayRow[] {
  const tz = opts.timezone
  const acc = new Map<string, Acc>()
  const get = (day: string, key: string, name: string) => {
    const k = `${day}\u0000${key}`
    let a = acc.get(k)
    if (!a) {
      a = { day, key, name, soldUnits: 0, returnedUnits: 0, priceTimesUnits: 0, gross: 0, discount: 0 }
      acc.set(k, a)
    }
    return a
  }

  // Line item uid -> product key, so a return that only names source_line_item_uid can find its product.
  const keyByUid = new Map<string, string>()
  const keyOf = (li: { catalog_object_id?: string; name?: string }) =>
    li.catalog_object_id ? li.catalog_object_id : slug((li.name ?? '').trim())

  const dayOf = (o: SquareOrder) => localDay(o.closed_at ?? o.created_at ?? '', tz)

  for (const o of orders) {
    for (const li of o.line_items ?? []) {
      if (li.uid && saleLine(li)) keyByUid.set(li.uid, keyOf(li))
    }
  }

  for (const o of orders) {
    const day = dayOf(o)
    if (!day) continue

    for (const li of o.line_items ?? []) {
      const sale = saleLine(li)
      if (!sale) continue
      const name = displayName(li.name, li.variation_name)
      const a = get(day, keyOf(li), name)
      if (name < a.name) a.name = name
      a.soldUnits += sale.units
      a.priceTimesUnits += sale.units * sale.base
      const gross = cents(li.gross_sales_money) ?? sale.base * sale.units
      a.gross += gross
      a.discount += Math.max(0, cents(li.total_discount_money) ?? 0)
    }

    for (const ret of o.returns ?? []) {
      for (const rl of ret.return_line_items ?? []) {
        const units = qty(rl.quantity)
        if (units === null) continue
        const key =
          rl.catalog_object_id ||
          (rl.source_line_item_uid ? keyByUid.get(rl.source_line_item_uid) : undefined) ||
          (rl.name ? slug(rl.name.trim()) : undefined)
        if (!key) continue
        get(day, key, displayName(rl.name, rl.variation_name)).returnedUnits += units
      }
    }
  }

  const rows: SalesDayRow[] = []
  for (const a of acc.values()) {
    const units = a.soldUnits - a.returnedUnits
    if (a.soldUnits <= 0 || units <= 1e-9) continue
    const price = a.priceTimesUnits / a.soldUnits / 100
    if (!(price > 0)) continue
    const discountPct = a.gross > 0 ? Math.min(1, Math.max(0, a.discount / a.gross)) : null
    const pct = discountPct === null ? null : r(discountPct, 4)
    rows.push({
      day: a.day,
      product_key: a.key,
      product_name: a.name,
      units: r(units, 3),
      price: r(price, 4),
      discount_pct: pct,
      promo_flag: pct !== null && pct > 0,
    })
  }
  rows.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : x.product_key < y.product_key ? -1 : x.product_key > y.product_key ? 1 : 0))
  return rows
}

function saleLine(li: SquareLineItem): { units: number; base: number } | null {
  if (li.item_type && SKIPPED_TYPES.has(li.item_type.toUpperCase())) return null
  const units = qty(li.quantity)
  const base = cents(li.base_price_money)
  if (units === null || base === null || !(base > 0)) return null
  return { units, base }
}
