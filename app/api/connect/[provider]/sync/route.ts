import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Insight } from '@/lib/business'
import { aggregateLines, mergeWindow, type ConnectorSalesRow } from '@/lib/connectors/aggregate'
import { authorise, fail, notSetUp, openSquare, squareSetup } from '@/lib/connectors/server'
import { updateConnection } from '@/lib/connectors/store'
import { collectSales, SYNC_FILENAME } from '@/lib/connectors/sync'
import { ConnectorError } from '@/lib/connectors/types'
import type { InventoryRow } from '@/lib/data/intake'
import { checkSalesRows, computeResults } from '@/lib/data/process'
import { engineConfigured, estimateWithEngine } from '@/lib/engine'
import { generateDataInsight } from '@/lib/insights/data'
import { storeInsight, storeResults } from '@/lib/results-store'
import { createAdminClient } from '@/lib/supabase-server'

export const maxDuration = 60

const PAGE = 1000

async function loadAll<T>(supabase: SupabaseClient, table: string, columns: string, businessId: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .eq('business_id', businessId)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

// POST { businessId } with the user's bearer token. Reads new sales from the till, rebuilds the product-days they
// touch, and stores and computes them exactly as a CSV sales upload is stored and computed.
export async function POST(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params
  if (provider !== 'square') return fail(404, 'That connection is not available yet.')
  const setup = squareSetup(request.nextUrl.origin)
  if (!setup) return notSetUp()

  let body: { businessId?: unknown }
  try {
    body = await request.json()
  } catch {
    return fail(400, 'Send a JSON body.')
  }
  const caller = await authorise(request, body.businessId, {})
  if (caller instanceof Response) return caller
  const { supabase, business } = caller
  const admin = createAdminClient()

  const open = await openSquare(setup, admin, supabase, business.id)
  if ('error' in open) return fail(open.status, open.error)
  const { row, connector } = open

  // Merge into earlier synced rows only when the current sales data came from this sync; otherwise read a full year.
  const { data: latest } = await supabase
    .from('data_uploads')
    .select('filename')
    .eq('business_id', business.id)
    .eq('kind', 'sales')
    .order('created_at', { ascending: false })
    .limit(1)
  const incremental = Boolean(row.last_synced_at) && latest?.[0]?.filename === SYNC_FILENAME

  let collected
  try {
    collected = await collectSales(connector, { lastSyncedAt: incremental ? row.last_synced_at : null })
  } catch (e) {
    const message = e instanceof ConnectorError ? e.message : 'Square could not be read just now. Try again in a minute.'
    const lost = e instanceof ConnectorError && e.status === 401
    await updateConnection(admin, supabase, business.id, row.id, { last_error: message, ...(lost ? { status: 'error' as const } : {}) })
    return fail(502, message)
  }

  if (incremental && !collected.window) {
    await updateConnection(admin, supabase, business.id, row.id, { last_synced_at: collected.syncedThrough, last_error: null, status: 'active' })
    return NextResponse.json({ changed: false, message: 'No new sales since the last sync.', complete: collected.complete })
  }

  const { rows: fresh, report } = aggregateLines(collected.lines)
  let rows: ConnectorSalesRow[] = fresh
  if (incremental && collected.window) {
    try {
      const existing = await loadAll<ConnectorSalesRow>(
        supabase,
        'sales_observations',
        'product,observed_on,price,units,promo_flag,discount_pct',
        business.id,
      )
      rows = mergeWindow(
        existing.map((r) => ({ ...r, price: Number(r.price), units: Number(r.units), discount_pct: r.discount_pct === null ? null : Number(r.discount_pct) })),
        fresh,
        collected.window.from,
        collected.window.to,
      )
    } catch {
      return fail(500, 'Could not read your existing data.')
    }
  }
  if (rows.length === 0) {
    await updateConnection(admin, supabase, business.id, row.id, { last_synced_at: collected.syncedThrough, last_error: null, status: 'active' })
    return NextResponse.json({ changed: false, message: 'Square has no completed sales with a posted price yet.', complete: collected.complete })
  }
  const checked = checkSalesRows(rows)
  if (!checked.ok) return fail(500, 'Some sales from Square were not in the expected shape, so nothing was changed.')

  // From here on this mirrors app/api/uploads/route.ts for a sales file.
  let stock: InventoryRow[]
  try {
    stock = await loadAll<InventoryRow>(supabase, 'inventory_observations', 'id,product,observed_on,stock_on_hand,reorder_point', business.id)
  } catch {
    return fail(500, 'Could not read your existing data.')
  }
  const sales = checked.rows
  const results = computeResults(sales, stock)
  if (results.elasticity && sales.length && engineConfigured()) {
    const outcome = await estimateWithEngine(sales, {
      business_id: business.id,
      industry: business.industry,
      country_code: business.country_code ?? null,
      competition_scope: business.competition_scope,
      price_point: business.key_components?.price_point ?? undefined,
    }, { timeoutMs: 30_000 })
    if (outcome.ok) results.elasticity.engine = outcome.result
    else {
      results.elasticity.engine_error = outcome.reason
      console.error('LAEE engine:', outcome.reason)
    }
  }

  const fullReport = { ...report, rows_kept: rows.length, date_from: rows[0].observed_on, date_to: rows[rows.length - 1].observed_on, products: new Set(rows.map((r) => r.product.toLowerCase())).size }
  const { data: upload, error: uploadError } = await supabase
    .from('data_uploads')
    .insert({ business_id: business.id, kind: 'sales', filename: SYNC_FILENAME, status: 'ready', report: fullReport })
    .select('id')
    .single<{ id: string }>()
  if (uploadError || !upload) return fail(500, 'Could not save the synced sales.')

  for (let i = 0; i < rows.length; i += PAGE) {
    const chunk = rows.slice(i, i + PAGE).map((r) => ({ ...r, business_id: business.id, upload_id: upload.id }))
    const { error } = await supabase.from('sales_observations').insert(chunk)
    if (error) {
      await supabase.from('data_uploads').delete().eq('id', upload.id)
      return fail(500, 'Could not save all of the synced sales, so nothing was changed.')
    }
  }
  await supabase.from('data_uploads').delete().eq('business_id', business.id).eq('kind', 'sales').neq('id', upload.id)

  const insight = await generateDataInsight(results)
  const resultRows = (['elasticity', 'forecast', 'inventory'] as const)
    .filter((k) => results[k])
    .map((k) => ({ business_id: business.id, upload_id: upload.id, kind: k, payload: results[k] }))
  const insightRow = { business_id: business.id, scope: 'data' as const, body: insight.points.join('\n'), model: insight.model, grounding: insight.grounding }
  const stored = await storeResults(admin, supabase, resultRows)
  const storedInsight = await storeInsight(admin, supabase, insightRow)
  const persisted = stored.every((r) => r.ok) && storedInsight.ok
  if (!persisted) {
    const reason = [...stored, storedInsight].find((r) => !r.ok)
    console.error('Could not store results:', reason && !reason.ok ? reason.reason : 'unknown')
  }
  await updateConnection(admin, supabase, business.id, row.id, { last_synced_at: collected.syncedThrough, last_error: null, status: 'active' })

  const now = new Date().toISOString()
  const savedInsight: Insight = storedInsight.ok
    ? { ...insightRow, id: storedInsight.id, created_at: now }
    : ({ ...insightRow, id: null, created_at: now } as unknown as Insight)
  return NextResponse.json({
    changed: true,
    uploadId: upload.id,
    report: fullReport,
    results,
    insight: savedInsight,
    persisted,
    complete: collected.complete,
    message: collected.complete
      ? `Synced ${rows.length.toLocaleString('en-US')} product-days from Square.`
      : `Synced ${rows.length.toLocaleString('en-US')} product-days so far. Click Sync now again to read the rest.`,
  })
}
