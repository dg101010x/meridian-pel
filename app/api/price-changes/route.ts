import { NextResponse, type NextRequest } from 'next/server'
import { authorise, fail, notSetUp, openSquare, squareSetup } from '@/lib/connectors/server'
import { createPriceChange, finishPriceChange } from '@/lib/connectors/store'
import { ConnectorError } from '@/lib/connectors/types'
import { createAdminClient } from '@/lib/supabase-server'

export const maxDuration = 30

// POST { businessId, productId | externalVariationId, newPrice } with the owner's bearer token. The owner approves a
// suggested price; we write an audit row, set the price in Square, and mark the row applied or failed.
// productId is the product name as Meridian shows it, matched to the Square catalog by the same naming rule.
export async function POST(request: NextRequest) {
  const setup = squareSetup(request.nextUrl.origin)
  if (!setup) return notSetUp()

  let body: { businessId?: unknown; productId?: unknown; externalVariationId?: unknown; newPrice?: unknown }
  try {
    body = await request.json()
  } catch {
    return fail(400, 'Send a JSON body.')
  }
  // Re-checks sign-in, the allowlist and ownership on every approval; nothing is trusted from an earlier page load.
  const caller = await authorise(request, body.businessId, { owner: true })
  if (caller instanceof Response) return caller
  const newPrice = typeof body.newPrice === 'number' ? Math.round(body.newPrice * 100) / 100 : NaN
  if (!Number.isFinite(newPrice) || newPrice <= 0) return fail(400, 'The new price must be a number above zero.')
  const byId = typeof body.externalVariationId === 'string' && body.externalVariationId ? body.externalVariationId : null
  const byName = typeof body.productId === 'string' && body.productId.trim() ? body.productId.trim() : null
  if (!byId && !byName) return fail(400, 'Say which product to change.')

  const admin = createAdminClient()
  const open = await openSquare(setup, admin, caller.supabase, caller.business.id)
  if ('error' in open) return fail(open.status, open.error)

  let variationId = byId
  let product = byName ?? ''
  let oldPrice: number | null = null
  try {
    const items = await open.connector.listItems()
    const matches = byId
      ? items.filter((i) => i.externalVariationId === byId)
      : items.filter((i) => i.name.toLowerCase() === byName!.toLowerCase())
    if (matches.length === 0) return fail(404, `We could not find "${byName ?? byId}" in your Square catalog.`)
    if (matches.length > 1) return fail(409, `More than one product in Square is called "${byName}". Change it in Square directly.`)
    variationId = matches[0].externalVariationId
    product = matches[0].name
    oldPrice = matches[0].price
  } catch (e) {
    return fail(502, e instanceof ConnectorError ? e.message : 'Square could not be read just now. Try again in a minute.')
  }

  const audit = await createPriceChange(admin, caller.supabase, {
    business_id: caller.business.id,
    connection_id: open.row.id,
    external_variation_id: variationId!,
    product,
    old_price: oldPrice && oldPrice > 0 ? oldPrice : null,
    new_price: newPrice,
    approved_by: caller.userId,
  })
  // No audit row, no write: every price Meridian changes must be on record.
  if (!audit.ok) return fail(500, 'Could not record the approval, so the price was not changed.')

  const result = await open.connector.setPrice({ externalVariationId: variationId!, newPrice })
  const finished = await finishPriceChange(admin, caller.supabase, caller.business.id, audit.value, {
    status: result.ok ? 'applied' : 'failed',
    error: result.ok ? null : result.reason,
    old_price: result.ok && result.oldPrice && result.oldPrice > 0 ? result.oldPrice : null,
  })
  if (!finished.ok) console.error('Could not finish price change record', audit.value)
  if (!result.ok) return fail(result.conflict ? 409 : 502, result.reason)
  return NextResponse.json({
    id: audit.value,
    product,
    oldPrice: result.oldPrice,
    newPrice: result.newPrice,
    message: `${product} is now ${result.newPrice.toFixed(2)} in Square.`,
  })
}
