// Server only. Turns one approved price idea into a price change in Square, with an audit trail in sq_proposals
// and sq_events. The price comes from the stored engine result, never from the browser: the browser only names
// which idea the owner approved.

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseView, type Recommendation } from '@/lib/view'
import { PriceWriteRefused, setVariationPrice, type PriceRefusal } from './catalog'
import type { SquareFetchOpts } from './client'
import { getValidAccessToken, logEvent, type Connection } from './server-db'

/** A change bigger than this either way is refused outright, whatever the engine says. A safety stop, not a rule. */
const MAX_STEP = 0.25
/** A proposal stuck in 'approved' this long (a crashed request) may be tried again. */
const STALE_MS = 5 * 60 * 1000
/** Ideas older than this are not applied: sales may have moved since. Sync again for fresh ideas. */
const RESULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export type ApproveOutcome =
  | { ok: true; status: 'applied'; product: string; fromCents: number; toCents: number; currency: string; already: boolean }
  | { ok: false; reason: ApproveRefusal }

export type ApproveRefusal =
  | 'confirm_needed'
  | 'not_active'
  | 'no_result'
  | 'result_too_old'
  | 'idea_not_found'
  | 'not_a_price_change'
  | 'below_floor'
  | 'step_too_large'
  | 'not_in_catalog'
  | 'in_progress'
  | PriceRefusal

/** Plain words for each refusal. Every one leaves Square unchanged. */
export const REFUSAL_TEXT: Record<ApproveRefusal, string> = {
  confirm_needed: 'Confirm that Meridian may change prices in Square.',
  not_active: 'This connection needs attention before prices can change. Reconnect it and try again.',
  no_result: 'Sync your sales first so there is an idea to approve.',
  result_too_old: 'These ideas are more than a week old. Sync now for fresh ones, then approve.',
  idea_not_found: 'This idea is out of date. Refresh the page to see the latest ideas.',
  not_a_price_change: 'This idea does not change the price, so there is nothing to send to Square.',
  below_floor: 'This price would sit below your price floor, so Meridian will not set it.',
  step_too_large: 'This change is bigger than Meridian will make in one step. Change it in Square if you are sure.',
  not_in_catalog: 'We could not match this product to an item in your Square catalog. Sync again, or change it in Square.',
  in_progress: 'This change is already being sent to Square. Refresh in a moment.',
  item_not_found: 'This item is no longer in your Square catalog.',
  variation_not_found: 'This item is no longer in your Square catalog.',
  not_fixed_price: 'This item has no fixed price in Square, so change it there.',
  currency_mismatch: 'This item is priced in a different currency in Square, so change it there.',
  location_prices: 'This item has its own price at some locations. Change it in Square so every location stays right.',
  price_changed_in_square: 'The price in Square changed since your last sync. Sync again, then approve.',
}

type ResultRow = { id: string; computed_at: string; payload: Record<string, unknown> | null }
type CatalogRow = { item_id: string; price_cents: number | string | null; currency: string | null }
type ProposalRow = { id: string; status: string; approved_at: string | null; current_cents: number; proposed_cents: number; product_name: string }

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`Database error while ${what}${error?.message ? `: ${error.message}` : ''}`)
}

function findIdea(payload: Record<string, unknown>, recId: string): Recommendation | null {
  const view = parseView(payload.view)
  return view?.inbox.find((r) => r.id === recId) ?? null
}

/**
 * Applies the approved idea `recId` from the connection's latest result. The caller has already checked that the
 * signed-in user owns the connection. `confirm` is the owner's yes to Meridian changing prices in Square; it is
 * needed once per connection and recorded in sq_connections.writeback_confirmed_at.
 */
export async function approvePriceChange(
  db: SupabaseClient,
  input: { connectionId: string; userId: string; recId: string; confirm: boolean },
  opts: { now?: Date; fetchFn?: typeof fetch; square?: SquareFetchOpts } = {},
): Promise<ApproveOutcome> {
  const now = opts.now ?? new Date()
  const { accessToken, connection } = await getValidAccessToken(db, input.connectionId, { now, fetchFn: opts.fetchFn })
  if (connection.status !== 'active') return { ok: false, reason: 'not_active' }
  if (!connection.writeback_confirmed_at) {
    if (!input.confirm) return { ok: false, reason: 'confirm_needed' }
    const { error } = await db.from('sq_connections').update({ writeback_confirmed_at: now.toISOString() }).eq('id', connection.id)
    if (error) fail('recording the confirmation', error)
  }

  const { data: results, error: resErr } = await db
    .from('sq_results')
    .select('id, computed_at, payload')
    .eq('connection_id', connection.id)
    .order('computed_at', { ascending: false })
    .limit(1)
  if (resErr) fail('loading the latest result', resErr)
  const result = ((results ?? []) as ResultRow[])[0]
  if (!result?.payload) return { ok: false, reason: 'no_result' }
  const age = now.getTime() - new Date(result.computed_at).getTime()
  if (!Number.isFinite(age) || age > RESULT_MAX_AGE_MS) return { ok: false, reason: 'result_too_old' }

  const idea = findIdea(result.payload, input.recId)
  if (!idea) return { ok: false, reason: 'idea_not_found' }
  if (idea.primary_action === 'none' || idea.kind === 'hold' || idea.guard) return { ok: false, reason: 'not_a_price_change' }
  if (idea.bounds.stays_above_floor === false) return { ok: false, reason: 'below_floor' }

  const keys = (result.payload.sq_product_keys ?? {}) as Record<string, unknown>
  const variationId = typeof keys[idea.product] === 'string' ? (keys[idea.product] as string) : null
  if (!variationId) return { ok: false, reason: 'not_in_catalog' }

  // Already applied (a double tap, or a reload after success): answer the same, before the catalog (which now
  // shows the new price) makes it look like there is nothing to change.
  const key = `${result.id}:${input.recId}`
  const { data: done, error: doneErr } = await db
    .from('sq_proposals')
    .select('id, status, approved_at, current_cents, proposed_cents, product_name')
    .eq('idempotency_key', key)
    .eq('status', 'applied')
    .maybeSingle<ProposalRow>()
  if (doneErr) fail('loading the proposal', doneErr)
  if (done) {
    const cur = connection.currency ?? 'USD'
    return { ok: true, status: 'applied', product: idea.product, fromCents: Number(done.current_cents), toCents: Number(done.proposed_cents), currency: cur, already: true }
  }

  const { data: cat, error: catErr } = await db
    .from('sq_catalog')
    .select('item_id, price_cents, currency')
    .eq('connection_id', connection.id)
    .eq('variation_id', variationId)
    .maybeSingle<CatalogRow>()
  if (catErr) fail('loading the catalog', catErr)
  const fromCents = cat?.price_cents === null || cat?.price_cents === undefined ? null : Number(cat.price_cents)
  const currency = cat?.currency ?? connection.currency
  if (!cat || fromCents === null || !Number.isFinite(fromCents) || fromCents <= 0 || !currency) return { ok: false, reason: 'not_in_catalog' }

  const toCents = Math.round(idea.bounds.proposed_price * 100)
  if (!Number.isFinite(toCents) || toCents <= 0 || toCents === fromCents) return { ok: false, reason: 'not_a_price_change' }
  if (Math.abs(toCents - fromCents) / fromCents > MAX_STEP) return { ok: false, reason: 'step_too_large' }

  // One proposal per (result, idea): a double tap or a retry lands on the same row.
  const claim = await claimProposal(db, connection, {
    key,
    variationId,
    product: idea.product,
    fromCents,
    toCents,
    userId: input.userId,
    now,
  })
  if (claim.kind === 'applied') {
    return { ok: true, status: 'applied', product: idea.product, fromCents: claim.row.current_cents, toCents: claim.row.proposed_cents, currency, already: true }
  }
  if (claim.kind === 'busy') return { ok: false, reason: 'in_progress' }

  try {
    const v = await setVariationPrice(
      connection.env,
      accessToken,
      { itemId: cat.item_id, variationId, expectedCents: fromCents, newCents: toCents, currency, idempotencyKey: randomUUID() },
      { ...opts.square, fetchFn: opts.fetchFn ?? opts.square?.fetchFn },
    )
    await db
      .from('sq_proposals')
      .update({ status: 'applied', applied_at: new Date().toISOString(), square_version_before: v.versionBefore, square_version_after: v.versionAfter, error: null })
      .eq('id', claim.row.id)
    // Keep the cached catalog in step so the next approval compares against the new price.
    await db.from('sq_catalog').update({ price_cents: toCents, version: v.versionAfter, updated_at: new Date().toISOString() }).eq('connection_id', connection.id).eq('variation_id', variationId)
    await logEvent(db, connection.id, 'price_applied', { proposal_id: claim.row.id, variation_id: variationId, from_cents: fromCents, to_cents: toCents }).catch(() => {})
    return { ok: true, status: 'applied', product: idea.product, fromCents, toCents, currency, already: false }
  } catch (e) {
    const reason = e instanceof PriceWriteRefused ? e.reason : null
    await db
      .from('sq_proposals')
      .update({ status: 'failed', error: reason ?? (e instanceof Error ? e.name : 'unknown') })
      .eq('id', claim.row.id)
    await logEvent(db, connection.id, 'price_failed', { proposal_id: claim.row.id, variation_id: variationId, reason: reason ?? 'error' }).catch(() => {})
    if (reason) return { ok: false, reason }
    throw e
  }
}

type Claim = { kind: 'claimed'; row: ProposalRow } | { kind: 'applied'; row: ProposalRow } | { kind: 'busy' }

async function claimProposal(
  db: SupabaseClient,
  connection: Connection,
  p: { key: string; variationId: string; product: string; fromCents: number; toCents: number; userId: string; now: Date },
): Promise<Claim> {
  const approved = { status: 'approved', approved_by: p.userId, approved_at: p.now.toISOString(), current_cents: p.fromCents, proposed_cents: p.toCents, error: null }
  const { data: inserted, error: insErr } = await db
    .from('sq_proposals')
    .insert({
      connection_id: connection.id,
      variation_id: p.variationId,
      product_name: p.product,
      idempotency_key: p.key,
      created_by: p.userId,
      ...approved,
    })
    .select('id, status, approved_at, current_cents, proposed_cents, product_name')
  if (!insErr && Array.isArray(inserted) && inserted[0]) return { kind: 'claimed', row: inserted[0] as ProposalRow }
  if (insErr && insErr.code !== '23505') fail('saving the proposal', insErr)

  const { data: existing, error: exErr } = await db
    .from('sq_proposals')
    .select('id, status, approved_at, current_cents, proposed_cents, product_name')
    .eq('idempotency_key', p.key)
    .maybeSingle<ProposalRow>()
  if (exErr) fail('loading the proposal', exErr)
  if (!existing) return { kind: 'busy' }
  if (existing.status === 'applied') return { kind: 'applied', row: existing }

  // Retake a failed proposal, or one left 'approved' by a request that died. The status in the filter makes the
  // retake race-safe: only one request's update matches.
  const stale = !existing.approved_at || p.now.getTime() - new Date(existing.approved_at).getTime() > STALE_MS
  if (existing.status === 'approved' && !stale) return { kind: 'busy' }
  if (existing.status !== 'failed' && existing.status !== 'approved') return { kind: 'busy' }
  let q = db.from('sq_proposals').update(approved).eq('id', existing.id).eq('status', existing.status)
  if (existing.approved_at) q = q.eq('approved_at', existing.approved_at)
  const { data: retaken, error: reErr } = await q.select('id, status, approved_at, current_cents, proposed_cents, product_name')
  if (reErr) fail('retaking the proposal', reErr)
  return Array.isArray(retaken) && retaken[0] ? { kind: 'claimed', row: retaken[0] as ProposalRow } : { kind: 'busy' }
}
