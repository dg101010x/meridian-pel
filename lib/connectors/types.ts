// Provider-neutral contract for point-of-sale connections. Everything provider-specific (URLs, field names,
// money in minor units, pagination tokens) stays inside an adapter such as lib/connectors/square.ts.
// Money here is always in decimal currency units (12.5 means 12.50), never cents.

export const PROVIDERS = ['square', 'clover', 'stripe', 'shopify'] as const
export type Provider = (typeof PROVIDERS)[number]

export type ConnectorTokens = {
  accessToken: string
  refreshToken: string | null
  /** ISO timestamp, or null when the provider did not say. */
  expiresAt: string | null
  /** The provider's id for the seller's account. */
  merchantId: string | null
  scopes: string[]
}

/** One sold (or returned) line, already in the shop's own calendar day. */
export type SaleLine = {
  externalItemId: string
  /** The sellable variant (size, colour) the price belongs to; null for a custom amount typed at the till. */
  externalVariationId: string | null
  /** The name Meridian files the product under. */
  name: string
  /** Shop-local calendar day, YYYY-MM-DD. */
  date: string
  quantity: number
  /** What the customer paid per unit after discounts, before tax. */
  unitPriceCharged: number
  /** The posted price per unit before any discount. */
  listPrice: number
  discounted: boolean
  /** A returned line. It is never counted as a sale. */
  refunded: boolean
}

export type SalesPage = { lines: SaleLine[]; cursor: string | null }

/** `updated` finds orders changed in the window (late refunds, edits); `closed` finds orders completed in it. */
export type SalesQuery = { since: string; until: string; cursor?: string | null; by?: 'updated' | 'closed' }

export type CatalogEntry = {
  externalItemId: string
  externalVariationId: string
  /** Same naming rule as SaleLine.name, so a product in Meridian can be matched back to the till. */
  name: string
  price: number | null
  currency: string | null
}

export type PriceWrite = { externalVariationId: string; newPrice: number }
export type PriceWriteResult =
  | { ok: true; oldPrice: number | null; newPrice: number }
  | { ok: false; reason: string; conflict?: boolean }

export interface PosConnector {
  readonly provider: Provider
  authorizeUrl(state: string): string
  exchangeCode(code: string): Promise<ConnectorTokens>
  refresh(tokens: ConnectorTokens): Promise<ConnectorTokens>
  revoke(tokens: ConnectorTokens): Promise<void>
  fetchSales(query: SalesQuery): Promise<SalesPage>
  listItems(): Promise<CatalogEntry[]>
  setPrice(change: PriceWrite): Promise<PriceWriteResult>
}

/** An error whose message is safe to show the owner. Adapters never put tokens in it. */
export class ConnectorError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly code: string | null = null,
  ) {
    super(message)
    this.name = 'ConnectorError'
  }
}

export const NOT_SET_UP = 'Square is not set up yet. Ask whoever runs Meridian to add the Square keys.'
