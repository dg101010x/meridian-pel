import { NextResponse, type NextRequest } from 'next/server'
import type { ElasticityResult } from '@/lib/stats/elasticity'
import type { HistoryRow } from '@/lib/stats/price-history'
import { isAllowed } from '@/lib/access'
import { planFor } from '@/lib/plan'
import { MAX_QUESTION_CHARS, answerFreeText } from '@/lib/why'
import { bearerToken, createUserClient } from '@/lib/supabase-server'

export const maxDuration = 30

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

// Free-text questions in the "Why" chat. The facts come from this business's stored results and price
// history, read under the caller's own row-level security. Nothing the browser sends is trusted as a number.
export async function POST(request: NextRequest) {
  const token = bearerToken(request.headers.get('authorization'))
  if (!token) return fail(401, 'Sign in again to continue.')
  const supabase = createUserClient(token)
  const { data: auth, error: authError } = await supabase.auth.getUser(token)
  if (authError || !auth.user) return fail(401, 'Sign in again to continue.')
  if (!(await isAllowed(supabase))) return fail(403, 'Meridian is invite-only for now.')

  let body: { businessId?: unknown; product?: unknown; question?: unknown }
  try {
    body = await request.json()
  } catch {
    return fail(400, 'Send a JSON body.')
  }
  if (typeof body.businessId !== 'string' || typeof body.product !== 'string' || typeof body.question !== 'string') {
    return fail(400, 'Send a businessId, product and question.')
  }
  const question = body.question.trim()
  if (!question) return fail(400, 'Ask a question.')
  if (question.length > MAX_QUESTION_CHARS * 2) return fail(400, 'Keep the question short.')
  if (body.product.length > 200) return fail(400, 'Unknown product.')

  const { data: result } = await supabase
    .from('computed_results')
    .select('payload')
    .eq('business_id', body.businessId)
    .eq('kind', 'elasticity')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ payload: ElasticityResult }>()
  const wanted = body.product.toLowerCase()
  const product = result?.payload.products.find((p) => p.product.toLowerCase() === wanted)
  if (!product) return fail(404, 'We have no results for that product.')

  const pattern = product.product.replace(/[\\%_]/g, '\\$&')
  const { data: rows, error } = await supabase
    .from('sales_observations')
    .select('observed_on,price,units')
    .eq('business_id', body.businessId)
    .ilike('product', pattern)
    .order('observed_on', { ascending: true })
    .range(0, 1999)
  if (error) return fail(500, 'Could not read the price history.')
  const history: HistoryRow[] = (rows ?? []).map((r) => ({ observed_on: r.observed_on as string, price: Number(r.price), units: Number(r.units) }))

  const reply = await answerFreeText(planFor(product, history), question)
  if (reply.fallback_reason) console.error('why:', reply.fallback_reason)
  return NextResponse.json({ answer: reply.answer, source: reply.source })
}
