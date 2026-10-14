import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Business, Insight } from '@/lib/business'
import type { InventoryRow, IntakeReport, Kind, SalesRow } from '@/lib/data/intake'
import { checkInventoryRows, checkSalesRows, computeResults } from '@/lib/data/process'
import { generateDataInsight } from '@/lib/insights/data'
import { isAllowed } from '@/lib/access'
import { bearerToken, createAdminClient, createUserClient } from '@/lib/supabase-server'

export const maxDuration = 60

const PAGE = 1000

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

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

export async function POST(request: NextRequest) {
  const token = bearerToken(request.headers.get('authorization'))
  if (!token) return fail(401, 'Sign in again to continue.')
  const supabase = createUserClient(token)
  const { data: auth, error: authError } = await supabase.auth.getUser(token)
  if (authError || !auth.user) return fail(401, 'Sign in again to continue.')
  if (!(await isAllowed(supabase))) return fail(403, 'Meridian is invite-only for now.')

  let body: { businessId?: unknown; kind?: unknown; filename?: unknown; report?: unknown; rows?: unknown }
  try {
    body = await request.json()
  } catch {
    return fail(400, 'Send a JSON body.')
  }
  if (typeof body.businessId !== 'string') return fail(400, 'Send a businessId.')
  if (body.kind !== 'sales' && body.kind !== 'inventory') return fail(400, 'kind must be sales or inventory.')
  const kind: Kind = body.kind
  const filename = typeof body.filename === 'string' ? body.filename.slice(0, 200) : null
  const report = (body.report && typeof body.report === 'object' ? body.report : {}) as IntakeReport

  const { data: business, error: businessError } = await supabase
    .from('businesses')
    .select('*')
    .eq('id', body.businessId)
    .maybeSingle<Business>()
  if (businessError) return fail(500, 'Could not load your business.')
  if (!business) return fail(404, 'Business not found.')

  const checked = kind === 'sales' ? checkSalesRows(body.rows) : checkInventoryRows(body.rows)
  if (!checked.ok) return fail(400, checked.error)

  // Computed before anything is stored, so a file that cannot be used never replaces a good one.
  let sales: SalesRow[] | null
  let stock: InventoryRow[] | null
  try {
    if (kind === 'sales') {
      sales = checked.rows as SalesRow[]
      stock = await loadAll<InventoryRow>(supabase, 'inventory_observations', 'id,product,observed_on,stock_on_hand,reorder_point', business.id)
    } else {
      stock = checked.rows as InventoryRow[]
      sales = await loadAll<SalesRow>(supabase, 'sales_observations', 'id,product,observed_on,price,units', business.id)
    }
  } catch {
    return fail(500, 'Could not read your existing data.')
  }
  const results = computeResults(sales, stock)

  const { data: upload, error: uploadError } = await supabase
    .from('data_uploads')
    .insert({ business_id: business.id, kind, filename, status: 'ready', report })
    .select('id')
    .single<{ id: string }>()
  if (uploadError || !upload) return fail(500, 'Could not save your upload.')

  const table = kind === 'sales' ? 'sales_observations' : 'inventory_observations'
  for (let i = 0; i < checked.rows.length; i += PAGE) {
    const chunk = checked.rows.slice(i, i + PAGE).map((r) => ({ ...r, business_id: business.id, upload_id: upload.id }))
    const { error } = await supabase.from(table).insert(chunk)
    if (error) {
      await supabase.from('data_uploads').delete().eq('id', upload.id) // cascades to rows
      return fail(500, 'Could not save all of your rows, so nothing was changed.')
    }
  }

  // A new file of a kind replaces the earlier ones, so results never mix two overlapping exports.
  await supabase.from('data_uploads').delete().eq('business_id', business.id).eq('kind', kind).neq('id', upload.id)

  const insight = await generateDataInsight(results)
  const admin = createAdminClient()
  let persisted = false
  let savedInsight: Insight | null = null
  if (admin) {
    const resultRows = (['elasticity', 'forecast', 'inventory'] as const)
      .filter((k) => results[k])
      .map((k) => ({ business_id: business.id, upload_id: upload.id, kind: k, payload: results[k] }))
    const { error: resultsError } = await admin.from('computed_results').insert(resultRows)
    const { data, error: insightError } = await admin
      .from('ai_insights')
      .insert({ business_id: business.id, scope: 'data', body: insight.points.join('\n'), model: insight.model, grounding: insight.grounding })
      .select()
      .single<Insight>()
    persisted = !resultsError && !insightError
    savedInsight = data
    if (!persisted) console.error('Could not store results:', resultsError?.message ?? insightError?.message)
  }

  return NextResponse.json({
    uploadId: upload.id,
    results,
    insight: savedInsight ?? { id: null, business_id: business.id, scope: 'data', body: insight.points.join('\n'), model: insight.model, grounding: insight.grounding, created_at: new Date().toISOString() },
    persisted,
  })
}
