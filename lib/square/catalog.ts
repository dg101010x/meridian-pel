import { SquareError, squareFetch, type SquareFetchOpts } from './client'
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

// ---- Price write-back ----------------------------------------------------------------------------------------

/** Why a price cannot be written. Each one tells the owner to change it in Square instead. */
export type PriceRefusal =
  | 'item_not_found'
  | 'variation_not_found'
  | 'not_fixed_price'
  | 'currency_mismatch'
  | 'location_prices'
  | 'price_changed_in_square'

export class PriceWriteRefused extends Error {
  reason: PriceRefusal
  constructor(reason: PriceRefusal) {
    super(`Price not written: ${reason}`)
    this.name = 'PriceWriteRefused'
    this.reason = reason
  }
}

export type SetPriceInput = {
  itemId: string
  variationId: string
  /** The price Meridian believes is live now. If Square shows something else, nothing is written. */
  expectedCents: number
  newCents: number
  currency: string
  idempotencyKey: string
}

type FullObject = CatalogObject & Record<string, unknown>

async function retrieveItem(env: SquareEnv, accessToken: string, itemId: string, opts?: SquareFetchOpts): Promise<FullObject> {
  try {
    const res = await squareFetch<{ object?: FullObject }>(env, accessToken, `/v2/catalog/object/${encodeURIComponent(itemId)}`, {}, opts)
    if (!res.object || res.object.type !== 'ITEM' || res.object.is_deleted) throw new PriceWriteRefused('item_not_found')
    return res.object
  } catch (e) {
    if (e instanceof SquareError && e.status === 404) throw new PriceWriteRefused('item_not_found')
    throw e
  }
}

/**
 * Sets one variation's price. UpsertCatalogObject replaces the whole item, so this reads the full item, changes
 * only that variation's `price_money` and sends everything else back untouched (other variations, inventory
 * tracking, location overrides, and `version` on the item and each variation). If the item changed between the
 * read and the write (VERSION_MISMATCH), it reads again and tries once more.
 */
export async function setVariationPrice(
  env: SquareEnv,
  accessToken: string,
  input: SetPriceInput,
  opts?: SquareFetchOpts,
): Promise<{ versionBefore: number | null; versionAfter: number | null }> {
  for (let attempt = 0; ; attempt++) {
    const item = await retrieveItem(env, accessToken, input.itemId, opts)
    const variation = (item.item_data?.variations ?? []).find((v) => v.id === input.variationId && !v.is_deleted)
    if (!variation) throw new PriceWriteRefused('variation_not_found')
    const d = variation.item_variation_data ?? {}
    if (d.pricing_type && d.pricing_type !== 'FIXED_PRICING') throw new PriceWriteRefused('not_fixed_price')
    if (!d.price_money || num(d.price_money.amount) === null) throw new PriceWriteRefused('not_fixed_price')
    if (d.price_money.currency !== input.currency) throw new PriceWriteRefused('currency_mismatch')
    // A location's own price would keep overriding the one we set, so the owner would see no change there.
    if ((d.location_overrides ?? []).some((o) => o?.price_money?.amount !== undefined && o.price_money.amount !== null)) {
      throw new PriceWriteRefused('location_prices')
    }
    if (num(d.price_money.amount) !== input.expectedCents) throw new PriceWriteRefused('price_changed_in_square')

    const versionBefore = num(variation.version)
    d.price_money = { amount: input.newCents, currency: input.currency }
    variation.item_variation_data = d

    try {
      const res = await squareFetch<{ catalog_object?: CatalogObject }>(
        env,
        accessToken,
        '/v2/catalog/object',
        { method: 'POST', body: { idempotency_key: attempt === 0 ? input.idempotencyKey : `${input.idempotencyKey}-r${attempt}`, object: item } },
        opts,
      )
      const after = (res.catalog_object?.item_data?.variations ?? []).find((v) => v.id === input.variationId)
      return { versionBefore, versionAfter: num(after?.version) }
    } catch (e) {
      const mismatch = e instanceof SquareError && e.errors.some((x) => x.code === 'VERSION_MISMATCH')
      if (!mismatch || attempt >= 1) throw e
    }
  }
}
