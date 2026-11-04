// Turns the stored owner view (or, without one, the plain per-product estimates) into the rows of the Products list.
// Pure: no React, no network, so the grouping and search can be tested on their own.

import type { ProductElasticity } from '@/lib/stats/elasticity'
import { VERDICT_LABEL, verdictFor, type VerdictKind } from '@/lib/verdict'
import type { Badge, Recommendation, Tone, ViewPayload } from '@/lib/view'

export type GroupKey = 'ideas' | 'steady' | 'leave'

export const GROUP_TITLE: Record<GroupKey, string> = {
  ideas: 'Ideas',
  steady: 'Held steady',
  leave: 'Leave alone',
}

export const GROUP_NOTE: Record<GroupKey, string> = {
  ideas: 'Prices worth trying or testing.',
  steady: 'A guard is holding these until there is enough evidence.',
  leave: 'The numbers say the current price is fine.',
}

export type ProductRow = {
  product: string
  group: GroupKey
  badge: Pick<Badge, 'text' | 'tone'>
  headline: string
  /** "N counted price changes", or null when the card does not say. */
  evidence: string | null
  /** The full card when the row comes from the owner view. */
  rec: Recommendation | null
}

/** Reads the count out of the engine's own sentence ("5 counted price changes behind this."). Never computes one. */
export function evidenceFrom(howSure: string): string | null {
  const m = /(\d+)\s+counted price changes?/i.exec(howSure)
  if (!m) return null
  const n = Number(m[1])
  return `${n} counted price ${n === 1 ? 'change' : 'changes'}`
}

function fromCard(rec: Recommendation, held: boolean): ProductRow {
  return {
    product: rec.product,
    group: held ? 'leave' : rec.guard ? 'steady' : 'ideas',
    badge: { text: rec.badge.text, tone: rec.badge.tone },
    headline: rec.headline,
    evidence: evidenceFrom(rec.how_sure),
    rec,
  }
}

export function rowsFromView(view: ViewPayload): ProductRow[] {
  return [...view.inbox.map((r) => fromCard(r, false)), ...view.held.map((r) => fromCard(r, true))]
}

const VERDICT_TONE: Record<VerdictKind, Tone> = { try_rise: 'green', test: 'amber', hold: 'grey' }

/** The fallback when no owner view is stored: the in-app estimate and its plain verdict. */
export function rowsFromElasticity(products: ProductElasticity[]): ProductRow[] {
  return products.map((p) => {
    const v = verdictFor(p)
    return {
      product: p.product,
      group: v.kind === 'hold' ? 'leave' : 'ideas',
      badge: { text: VERDICT_LABEL[v.kind], tone: VERDICT_TONE[v.kind] },
      headline: v.reason,
      evidence: p.changes_counted === undefined ? null : `${p.changes_counted} counted price ${p.changes_counted === 1 ? 'change' : 'changes'}`,
      rec: null,
    }
  })
}

export function productRows(view: ViewPayload | null, products: ProductElasticity[] | null): ProductRow[] {
  if (view) {
    const rows = rowsFromView(view)
    if (rows.length > 0) return rows
  }
  return products ? rowsFromElasticity(products) : []
}

export type Groups = { key: GroupKey; rows: ProductRow[] }[]

/** Filters by name (case-insensitive substring), keeps the group order, drops empty groups, sorts names within a group. */
export function groupRows(rows: ProductRow[], query: string): Groups {
  const q = query.trim().toLowerCase()
  const shown = q ? rows.filter((r) => r.product.toLowerCase().includes(q)) : rows
  const order: GroupKey[] = ['ideas', 'steady', 'leave']
  return order
    .map((key) => ({ key, rows: shown.filter((r) => r.group === key).sort((a, b) => a.product.localeCompare(b.product)) }))
    .filter((g) => g.rows.length > 0)
}

export type Found = { rec: Recommendation | null; estimate: ProductElasticity | null }

/** Looks a product up by name, ignoring case. Null when neither the view nor the estimates know it. */
export function findProduct(name: string, view: ViewPayload | null, products: ProductElasticity[] | null): Found | null {
  const key = name.trim().toLowerCase()
  const same = (s: string) => s.trim().toLowerCase() === key
  const rec = view ? ([...view.inbox, ...view.held].find((r) => same(r.product)) ?? null) : null
  const estimate = products?.find((p) => same(p.product)) ?? null
  return rec || estimate ? { rec, estimate } : null
}
