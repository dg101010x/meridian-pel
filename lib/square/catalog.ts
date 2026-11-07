import { squareFetch, type SquareFetchOpts } from './client'
import type { SquareEnv } from './config'
import { MAX_PAGES, displayName } from './orders'

export type CatalogVariationRow = {
  variation_id: string
  item_id: string
  name: string
  price_cents: number | null
  currency: string | null
  version: number | null
  has_location_override_price: boolean
}

type Money = { amount?: number | string | null; currency?: string | null }
type CatalogObject = {
  type?: string
  id?: string
  version?: number | string
  is_deleted?: boolean
  item_data?: { name?: string; variations?: CatalogObject[] }
  item_variation_data?: {
    item_id?: string
    name?: string
    pricing_type?: string
    price_money?: Money
    location_overrides?: { location_id?: string; price_money?: Money }[]
  }
}

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Every item variation in the catalog (one row per variation), following the list cursor. */
export async function fetchCatalogVariations(env: SquareEnv, accessToken: string, opts?: SquareFetchOpts): Promise<CatalogVariationRow[]> {
  const rows: CatalogVariationRow[] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new Error(`Catalog list did not finish within ${MAX_PAGES} pages`)
    const res = await squareFetch<{ objects?: CatalogObject[]; cursor?: string }>(
      env,
      accessToken,
      '/v2/catalog/list',
      { query: { types: 'ITEM', ...(cursor ? { cursor } : {}) } },
      opts,
    )
    for (const item of res.objects ?? []) {
      if (item.type !== 'ITEM' || item.is_deleted || !item.id) continue
      for (const v of item.item_data?.variations ?? []) {
        if (v.type !== 'ITEM_VARIATION' || v.is_deleted || !v.id) continue
        const d = v.item_variation_data ?? {}
        const money = d.price_money
        rows.push({
          variation_id: v.id,
          item_id: item.id,
          name: displayName(item.item_data?.name, d.name),
          price_cents: num(money?.amount),
          currency: typeof money?.currency === 'string' && money.currency ? money.currency : null,
          version: num(v.version),
          has_location_override_price: (d.location_overrides ?? []).some((o) => o?.price_money?.amount !== undefined && o.price_money.amount !== null),
        })
      }
    }
    if (!res.cursor) break
    if (seenCursors.has(res.cursor)) throw new Error('Catalog list returned a repeating cursor')
    seenCursors.add(res.cursor)
    cursor = res.cursor
  }
  return rows
}
