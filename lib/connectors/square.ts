// Square adapter. Every Square URL, field name and minor-unit amount lives here and nowhere else.
// All HTTP goes through `fetchFn` so tests run with no network. Tokens are never logged or put in errors.

import { randomUUID } from 'node:crypto'
import {
  ConnectorError,
  type CatalogEntry,
  type ConnectorTokens,
  type PosConnector,
  type PriceWrite,
  type PriceWriteResult,
  type SaleLine,
  type SalesPage,
  type SalesQuery,
} from './types'

/** Least access that does the job: read orders and the catalog, write catalog prices, read the location's time zone. */
export const SQUARE_SCOPES = ['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ', 'ITEMS_WRITE'] as const

// VERIFY: pin to the Square-Version the research confirms; field shapes below match the 2024-2025 Orders and Catalog APIs.
export const SQUARE_VERSION = '2025-01-23'

export type SquareEnv = 'sandbox' | 'production'
export type SquareConfig = { applicationId: string; applicationSecret: string; env: SquareEnv; redirectUrl: string }

export function squareEnv(raw: string | undefined = process.env.SQUARE_ENV): SquareEnv {
  return raw === 'production' ? 'production' : 'sandbox'
}

export function squareBaseUrl(env: SquareEnv): string {
  // VERIFY: sandbox host is connect.squareupsandbox.com; production is connect.squareup.com (OAuth and API share the host).
  return env === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com'
}

/** Null when the app is not set up; routes then answer "Square is not set up yet". */
export function squareConfigFromEnv(redirectUrl: string, env: NodeJS.ProcessEnv = process.env): SquareConfig | null {
  const applicationId = env.SQUARE_APPLICATION_ID
  const applicationSecret = env.SQUARE_APPLICATION_SECRET
  if (!applicationId || !applicationSecret) return null
  return { applicationId, applicationSecret, env: squareEnv(env.SQUARE_ENV), redirectUrl }
}

// ---------------------------------------------------------------------------------------------------
// Money

// VERIFY: Square amounts are in the currency's smallest unit; these ISO 4217 currencies have no minor unit.
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF', 'PYG', 'RWF'])

type Money = { amount?: number | string | null; currency?: string | null } | null | undefined

export function fromMinor(m: Money): number | null {
  if (!m || m.amount === null || m.amount === undefined) return null
  const n = Number(m.amount)
  if (!Number.isFinite(n)) return null
  return ZERO_DECIMAL.has(String(m.currency ?? '').toUpperCase()) ? n : n / 100
}

export function toMinor(value: number, currency: string | null | undefined): number {
  return ZERO_DECIMAL.has(String(currency ?? '').toUpperCase()) ? Math.round(value) : Math.round(value * 100)
}

// ---------------------------------------------------------------------------------------------------
// Dates

/** The calendar day an instant falls on in the shop's own time zone. */
export function localDate(iso: string, timeZone: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  // en-CA formats as YYYY-MM-DD.
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  } catch {
    return d.toISOString().slice(0, 10)
  }
}

/** Square's naming: the item name, plus the variation in brackets unless it is the default one. */
export function productName(itemName: string | null | undefined, variationName: string | null | undefined): string {
  const item = (itemName ?? '').trim() || 'Custom amount'
  const variation = (variationName ?? '').trim()
  // VERIFY: Square names a single-variation item's variation "Regular" by default.
  return variation && variation.toLowerCase() !== 'regular' && variation !== item ? `${item} (${variation})` : item
}

// ---------------------------------------------------------------------------------------------------
// Raw shapes we read (only the fields used).

type SqLineItem = {
  uid?: string
  name?: string
  variation_name?: string
  quantity?: string
  catalog_object_id?: string
  item_type?: string
  base_price_money?: Money
  gross_sales_money?: Money
  total_discount_money?: Money
}
type SqReturnLineItem = SqLineItem & { gross_return_money?: Money; source_line_item_uid?: string }
type SqOrder = {
  id: string
  location_id?: string
  state?: string
  created_at?: string
  updated_at?: string
  closed_at?: string
  line_items?: SqLineItem[]
  returns?: { source_order_id?: string; return_line_items?: SqReturnLineItem[] }[]
}
type SqCatalogObject = {
  type: string
  id: string
  version?: number
  is_deleted?: boolean
  item_data?: { name?: string; variations?: SqCatalogObject[] }
  item_variation_data?: {
    item_id?: string
    name?: string
    pricing_type?: string
    price_money?: Money
    track_inventory?: boolean
    location_overrides?: { location_id?: string; price_money?: Money; track_inventory?: boolean }[]
    [k: string]: unknown
  }
  [k: string]: unknown
}
type SqError = { category?: string; code?: string; detail?: string; field?: string }

export type SquareSession = { accessToken: string; locationId: string; timeZone: string }

export type SquareConnectorOptions = {
  config: SquareConfig
  session?: SquareSession
  fetchFn?: typeof fetch
  /** Orders per SearchOrders page. */
  pageSize?: number
  /** Waits between retries after a 429; tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>
}

export class SquareConnector implements PosConnector {
  readonly provider = 'square' as const
  private readonly base: string
  private readonly fetchFn: typeof fetch
  private readonly pageSize: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly itemIdByVariation = new Map<string, { itemId: string; itemName: string; variationName: string }>()

  constructor(private readonly opts: SquareConnectorOptions) {
    this.base = squareBaseUrl(opts.config.env)
    this.fetchFn = opts.fetchFn ?? fetch
    this.pageSize = opts.pageSize ?? 500 // VERIFY: SearchOrders limit max is 1000 per page.
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  // ----- OAuth ---------------------------------------------------------------------------------------

  authorizeUrl(state: string): string {
    const q = new URLSearchParams({
      client_id: this.opts.config.applicationId,
      scope: SQUARE_SCOPES.join(' '),
      state,
      redirect_uri: this.opts.config.redirectUrl, // VERIFY: Square accepts redirect_uri on authorize when it matches the dashboard value.
    })
    // Research: production must send session=false. VERIFY: whether the sandbox rejects it, so it is left off there.
    if (this.opts.config.env === 'production') q.set('session', 'false')
    return `${this.base}/oauth2/authorize?${q.toString()}`
  }

  async exchangeCode(code: string): Promise<ConnectorTokens> {
    return this.token({ grant_type: 'authorization_code', code, redirect_uri: this.opts.config.redirectUrl })
  }

  async refresh(tokens: ConnectorTokens): Promise<ConnectorTokens> {
    if (!tokens.refreshToken) throw new ConnectorError('Square did not give a way to renew this connection. Connect Square again.')
    const next = await this.token({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken })
    // VERIFY: code-flow refresh tokens do not rotate, so Square may omit refresh_token on refresh; keep the old one then.
    return { ...next, refreshToken: next.refreshToken ?? tokens.refreshToken, merchantId: next.merchantId ?? tokens.merchantId }
  }

  async revoke(tokens: ConnectorTokens): Promise<void> {
    // VERIFY: RevokeToken authenticates with "Authorization: Client <application secret>".
    const res = await this.fetchFn(`${this.base}/oauth2/revoke`, {
      method: 'POST',
      headers: { ...this.versionHeaders(), Authorization: `Client ${this.opts.config.applicationSecret}` },
      body: JSON.stringify({ client_id: this.opts.config.applicationId, access_token: tokens.accessToken }),
      cache: 'no-store',
    })
    if (!res.ok && res.status !== 401) throw await this.failure(res, 'Square did not confirm the disconnect.')
  }

  private async token(grant: Record<string, string>): Promise<ConnectorTokens> {
    const res = await this.fetchFn(`${this.base}/oauth2/token`, {
      method: 'POST',
      headers: this.versionHeaders(),
      body: JSON.stringify({ client_id: this.opts.config.applicationId, client_secret: this.opts.config.applicationSecret, ...grant }),
      cache: 'no-store',
    })
    if (!res.ok) throw await this.failure(res, 'Square did not accept the sign-in. Try connecting again.')
    const b = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!b || typeof b.access_token !== 'string') throw new ConnectorError('Square sent an unexpected reply. Try connecting again.')
    return {
      accessToken: b.access_token,
      refreshToken: typeof b.refresh_token === 'string' ? b.refresh_token : null,
      expiresAt: typeof b.expires_at === 'string' ? b.expires_at : null, // VERIFY: access tokens last 30 days.
      merchantId: typeof b.merchant_id === 'string' ? b.merchant_id : null,
      // VERIFY: ObtainToken does not echo scopes, so we record the ones we asked for.
      scopes: [...SQUARE_SCOPES],
    }
  }

  // ----- Locations -----------------------------------------------------------------------------------

  /** The location sales are read from, and its time zone. */
  async primaryLocation(accessToken: string): Promise<{ id: string; timeZone: string; currency: string | null }> {
    const body = await this.api<{ locations?: { id: string; status?: string; timezone?: string; currency?: string }[] }>(
      'GET',
      '/v2/locations',
      undefined,
      accessToken,
    )
    // VERIFY: multi-location sellers: we take the first ACTIVE location; the research may suggest /v2/locations/main or a picker.
    const loc = (body.locations ?? []).find((l) => l.status !== 'INACTIVE')
    if (!loc) throw new ConnectorError('Your Square account has no active location to read sales from.')
    return { id: loc.id, timeZone: loc.timezone || 'UTC', currency: loc.currency ?? null }
  }

  /** One location's time zone (IANA name), used to put each sale on the shop's own calendar day. */
  async location(accessToken: string, locationId: string): Promise<{ id: string; timeZone: string; currency: string | null }> {
    const body = await this.api<{ location?: { id: string; timezone?: string; currency?: string } }>(
      'GET',
      `/v2/locations/${encodeURIComponent(locationId)}`,
      undefined,
      accessToken,
    )
    if (!body.location) throw new ConnectorError('Square did not find the location this shop was connected to. Connect Square again.')
    return { id: body.location.id, timeZone: body.location.timezone || 'UTC', currency: body.location.currency ?? null }
  }

  // ----- Sales ---------------------------------------------------------------------------------------

  async fetchSales({ since, until, cursor, by = 'closed' }: SalesQuery): Promise<SalesPage> {
    const s = this.requireSession()
    const field = by === 'updated' ? 'updated_at' : 'closed_at'
    const body = await this.api<{ orders?: SqOrder[]; cursor?: string }>('POST', '/v2/orders/search', {
      location_ids: [s.locationId],
      limit: this.pageSize,
      ...(cursor ? { cursor } : {}),
      return_entries: false,
      query: {
        filter: {
          date_time_filter: { [field]: { start_at: since, end_at: until } },
          // VERIFY: only COMPLETED orders carry closed_at; return orders are also COMPLETED.
          state_filter: { states: ['COMPLETED'] },
        },
        // VERIFY: Square requires the sort field to match the date_time_filter field.
        sort: { sort_field: by === 'updated' ? 'UPDATED_AT' : 'CLOSED_AT', sort_order: 'ASC' },
      },
    })
    const orders = body.orders ?? []
    await this.loadVariations(orders)
    const lines = orders.flatMap((o) => this.normaliseOrder(o, s.timeZone))
    return { lines, cursor: body.cursor || null }
  }

  /** Pure: one Square order to normalised lines. Sold lines from line_items; returned lines from returns[]. */
  normaliseOrder(order: SqOrder, timeZone: string): SaleLine[] {
    const when = order.closed_at ?? order.created_at
    const date = when ? localDate(when, timeZone) : null
    if (!date) return []
    const out: SaleLine[] = []
    const push = (li: SqLineItem, refunded: boolean, gross: Money) => {
      const quantity = Number(li.quantity ?? '0')
      if (!Number.isFinite(quantity) || quantity <= 0) return
      const listPrice = fromMinor(li.base_price_money)
      if (listPrice === null) return
      const discount = fromMinor(li.total_discount_money) ?? 0
      // VERIFY: gross_sales_money = base price x quantity plus modifiers, before discounts and tax.
      const grossValue = fromMinor(gross) ?? listPrice * quantity
      const charged = Math.max(0, (grossValue - discount) / quantity)
      const variationId = li.catalog_object_id ?? null
      const known = variationId ? this.itemIdByVariation.get(variationId) : undefined
      out.push({
        externalItemId: known?.itemId ?? variationId ?? `custom:${(li.name ?? 'Custom amount').trim()}`,
        externalVariationId: variationId,
        name: productName(li.name ?? known?.itemName, li.variation_name ?? known?.variationName),
        date,
        quantity,
        unitPriceCharged: round(charged, 6),
        listPrice: round(listPrice, 6),
        discounted: discount > 0,
        refunded,
      })
    }
    for (const li of order.line_items ?? []) push(li, false, li.gross_sales_money)
    for (const r of order.returns ?? []) for (const li of r.return_line_items ?? []) push(li, true, li.gross_return_money)
    return out
  }

  /** Maps variation ids to their parent item, so lines from different sizes share an item id. */
  private async loadVariations(orders: SqOrder[]) {
    const ids = new Set<string>()
    for (const o of orders) {
      for (const li of o.line_items ?? []) if (li.catalog_object_id) ids.add(li.catalog_object_id)
      for (const r of o.returns ?? []) for (const li of r.return_line_items ?? []) if (li.catalog_object_id) ids.add(li.catalog_object_id)
    }
    const missing = [...ids].filter((id) => !this.itemIdByVariation.has(id))
    for (let i = 0; i < missing.length; i += 1000) {
      // VERIFY: BatchRetrieveCatalogObjects takes up to 1000 ids; deleted variations may be absent (we then fall back to the variation id).
      const body = await this.api<{ objects?: SqCatalogObject[]; related_objects?: SqCatalogObject[] }>('POST', '/v2/catalog/batch-retrieve', {
        object_ids: missing.slice(i, i + 1000),
        include_related_objects: true,
      })
      const items = new Map((body.related_objects ?? []).filter((o) => o.type === 'ITEM').map((o) => [o.id, o.item_data?.name ?? '']))
      for (const v of body.objects ?? []) {
        const itemId = v.item_variation_data?.item_id
        if (v.type === 'ITEM_VARIATION' && itemId) {
          this.itemIdByVariation.set(v.id, { itemId, itemName: items.get(itemId) ?? '', variationName: v.item_variation_data?.name ?? '' })
        }
      }
    }
  }

  // ----- Catalog -------------------------------------------------------------------------------------

  async listItems(): Promise<CatalogEntry[]> {
    const out: CatalogEntry[] = []
    let cursor: string | null = null
    for (let page = 0; page < 100; page++) {
      const q = new URLSearchParams({ types: 'ITEM' })
      if (cursor) q.set('cursor', cursor)
      const body: { objects?: SqCatalogObject[]; cursor?: string } = await this.api('GET', `/v2/catalog/list?${q}`)
      for (const item of body.objects ?? []) {
        if (item.is_deleted) continue
        for (const v of item.item_data?.variations ?? []) {
          if (v.is_deleted) continue
          const money = v.item_variation_data?.price_money
          out.push({
            externalItemId: item.id,
            externalVariationId: v.id,
            name: productName(item.item_data?.name, v.item_variation_data?.name),
            price: fromMinor(money),
            currency: money?.currency ?? null,
          })
        }
      }
      cursor = body.cursor || null
      if (!cursor) break
    }
    return out
  }

  /**
   * Square's upsert replaces the whole object: a field left out is cleared and a variation left out is deleted.
   * So we read the parent ITEM with all its variations, change only the target variation's price (and its
   * override for this shop's location, if it has one), and send the full ITEM back with the current `version`
   * on both the item and the variation. On a version conflict we read again and retry once.
   */
  async setPrice({ externalVariationId, newPrice }: PriceWrite): Promise<PriceWriteResult> {
    if (!Number.isFinite(newPrice) || newPrice <= 0) return { ok: false, reason: 'The new price must be above zero.' }
    const s = this.requireSession()
    for (let attempt = 0; attempt < 2; attempt++) {
      let item: SqCatalogObject
      try {
        const v = await this.api<{ object?: SqCatalogObject }>('GET', `/v2/catalog/object/${encodeURIComponent(externalVariationId)}`)
        const itemId = v.object?.type === 'ITEM_VARIATION' && !v.object.is_deleted ? v.object.item_variation_data?.item_id : undefined
        if (!itemId) return { ok: false, reason: 'That product is no longer in your Square catalog.' }
        const got = await this.api<{ object?: SqCatalogObject }>(
          'GET',
          `/v2/catalog/object/${encodeURIComponent(itemId)}?include_related_objects=true`,
        )
        if (!got.object || got.object.type !== 'ITEM' || !got.object.item_data) {
          return { ok: false, reason: 'That product is no longer in your Square catalog.' }
        }
        item = got.object
      } catch (e) {
        return { ok: false, reason: plain(e, 'Square could not find that product.') }
      }
      const variations = item.item_data!.variations ?? []
      const target = variations.find((x) => x.id === externalVariationId)
      if (!target?.item_variation_data) return { ok: false, reason: 'That product is no longer in your Square catalog.' }
      const data = target.item_variation_data
      const override = (data.location_overrides ?? []).find((o) => o.location_id === s.locationId && o.price_money)
      const oldPrice = fromMinor(override?.price_money ?? data.price_money)
      const currency = data.price_money?.currency ?? override?.price_money?.currency ?? (await this.locationCurrency())
      if (!currency) return { ok: false, reason: 'Square did not say which currency this product is priced in.' }
      const price = { amount: toMinor(newPrice, currency), currency }
      const updated: SqCatalogObject = {
        ...target, // keeps version, present_at_* and every field Square returned
        item_variation_data: {
          ...data, // keeps track_inventory, sku, stockable and the rest unchanged
          pricing_type: 'FIXED_PRICING',
          price_money: price,
          ...(data.location_overrides
            ? {
                // VERIFY (unverified in research): a location override price hides a base-price change at that
                // location, so the override for this shop's location gets the same new price. Others are untouched.
                location_overrides: data.location_overrides.map((o) =>
                  o.location_id === s.locationId && o.price_money ? { ...o, price_money: price } : o,
                ),
              }
            : {}),
        },
      }
      const object: SqCatalogObject = {
        ...item, // keeps the item's version and every other field
        item_data: { ...item.item_data!, variations: variations.map((x) => (x.id === externalVariationId ? updated : x)) },
      }
      const res = await this.send('POST', '/v2/catalog/object', { idempotency_key: randomUUID(), object })
      if (res.ok) return { ok: true, oldPrice, newPrice: fromMinor(price) ?? newPrice }
      const errors = await readErrors(res)
      // VERIFY: a stale version is answered with code VERSION_MISMATCH (HTTP 400 or 409).
      if (res.status === 409 || errors.some((x) => x.code === 'VERSION_MISMATCH' || x.code === 'CONFLICT')) {
        if (attempt === 0) continue
        return { ok: false, conflict: true, reason: 'The price was changed in Square at the same moment. Check it in Square and try again.' }
      }
      return { ok: false, reason: describeStatus(res.status, errors, 'Square did not accept the new price.') }
    }
    return { ok: false, reason: 'Square did not accept the new price.' }
  }

  private async locationCurrency(): Promise<string | null> {
    const s = this.requireSession()
    try {
      const b = await this.api<{ location?: { currency?: string } }>('GET', `/v2/locations/${encodeURIComponent(s.locationId)}`)
      return b.location?.currency ?? null
    } catch {
      return null
    }
  }

  // ----- HTTP ----------------------------------------------------------------------------------------

  private requireSession(): SquareSession {
    if (!this.opts.session) throw new ConnectorError('Square is not connected for this shop.')
    return this.opts.session
  }

  private versionHeaders(): Record<string, string> {
    return { 'Square-Version': SQUARE_VERSION, 'Content-Type': 'application/json', Accept: 'application/json' }
  }

  private authHeaders(accessToken?: string): Record<string, string> {
    return { ...this.versionHeaders(), Authorization: `Bearer ${accessToken ?? this.requireSession().accessToken}` }
  }

  /** One request, retried with backoff on 429 (Square publishes no limits and sends no rate-limit headers). */
  private async send(method: 'GET' | 'POST', path: string, body?: unknown, accessToken?: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await this.fetchFn(`${this.base}${path}`, {
          method,
          headers: this.authHeaders(accessToken),
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          cache: 'no-store',
        })
      } catch {
        throw new ConnectorError('Square could not be reached. Try again in a minute.')
      }
      if (res.status !== 429 || attempt >= 2) return res
      await this.sleep(500 * 3 ** attempt + Math.random() * 250)
    }
  }

  private async api<T>(method: 'GET' | 'POST', path: string, body?: unknown, accessToken?: string): Promise<T> {
    const res = await this.send(method, path, body, accessToken)
    if (!res.ok) throw await this.failure(res, 'Square did not answer as expected.')
    return (await res.json()) as T
  }

  private async failure(res: Response, fallback: string): Promise<ConnectorError> {
    const errors = await readErrors(res)
    return new ConnectorError(describeStatus(res.status, errors, fallback), res.status, errors[0]?.code ?? null)
  }
}

async function readErrors(res: Response): Promise<SqError[]> {
  const b = (await res.json().catch(() => null)) as { errors?: SqError[]; type?: string; message?: string } | null
  if (Array.isArray(b?.errors)) return b.errors
  // VERIFY: OAuth endpoints answer errors as { type, message } rather than { errors: [] }.
  return b?.type ? [{ code: b.type, detail: b.message }] : []
}

function describeStatus(status: number, errors: SqError[], fallback: string): string {
  if (status === 401) return 'Square no longer accepts this connection. Connect Square again.'
  if (status === 403) return 'Meridian does not have permission for that in Square. Connect Square again and allow access.'
  if (status === 429) return 'Square asked us to slow down. Try again in a few minutes.'
  if (status >= 500) return 'Square is having trouble right now. Try again later.'
  return errors[0]?.detail ? `${fallback} Square said: ${errors[0].detail}` : fallback
}

function plain(e: unknown, fallback: string): string {
  return e instanceof ConnectorError ? e.message : fallback
}

function round(n: number, dp: number) {
  const f = 10 ** dp
  return Math.round(n * f) / f
}
