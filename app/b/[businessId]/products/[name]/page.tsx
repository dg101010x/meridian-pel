'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useMemo } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { RecommendationCard } from '@/app/dashboard/recommendation-card'
import { BADGE_CLASS, TONE } from '@/app/dashboard/tone'
import { parseView } from '@/lib/view'
import { useBusiness } from '../../business-context'
import { PageHeader } from '../../page-header'
import { findProduct } from '../group'
import { PlanPanel } from '../plan-panel'
import { useProductTools } from '../use-product-tools'

function decode(raw: string | string[] | undefined): string {
  const s = Array.isArray(raw) ? raw[0] : raw
  if (!s) return ''
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export default function ProductPage() {
  const params = useParams<{ name: string }>()
  const name = decode(params.name)
  const { business, measured, loaded } = useBusiness()
  const { loadHistory, ask } = useProductTools(business.id)
  const elasticity = measured.results.elasticity
  const found = useMemo(
    () => findProduct(name, parseView(elasticity?.engine?.view), elasticity?.products ?? null),
    [name, elasticity],
  )
  const back = (
    <Link href={`/b/${business.id}/products`} className={`mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-full pr-3 text-sm font-semibold text-stone-800 hover:underline ${focusRing}`}>
      <Icon name="arrow-left" className="h-4 w-4" />
      All products
    </Link>
  )

  if (!loaded) {
    return (
      <>
        {back}
        <p aria-live="polite" className="text-stone-700">
          Reading this product
        </p>
      </>
    )
  }

  if (!found) {
    return (
      <>
        {back}
        <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
          <h1 className="font-serif text-3xl">We do not have a product called &ldquo;{name}&rdquo;</h1>
          <p className="mt-2 max-w-xl leading-relaxed text-stone-700">
            It may have been renamed in a newer upload, or it has not been measured yet. Pick it from the list, or upload your latest sales.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href={`/b/${business.id}/products`} className={`inline-flex min-h-11 items-center rounded-full bg-stone-900 px-5 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}>
              See all products
            </Link>
            <Link href={`/b/${business.id}/data`} className={`inline-flex min-h-11 items-center rounded-full border border-stone-300 bg-white px-5 text-sm font-semibold text-stone-900 hover:bg-stone-50 ${focusRing}`}>
              Go to Data
            </Link>
          </div>
        </div>
      </>
    )
  }

  const { rec, estimate } = found
  const title = rec?.product ?? estimate?.product ?? name

  return (
    <>
      {back}
      <PageHeader
        title={title}
        actions={rec && <span className={`${BADGE_CLASS} ${TONE[rec.badge.tone].chip}`}>{rec.badge.text}</span>}
      />
      <div className="space-y-6">
        {rec && (
          <ul role="list">
            <RecommendationCard rec={rec} />
          </ul>
        )}
        {estimate ? (
          <PlanPanel key={estimate.product} p={estimate} loadHistory={loadHistory} ask={ask} />
        ) : (
          <p className="text-sm text-stone-600">The price history and the Why chat need the product&apos;s measured estimate, which is not stored for this one yet.</p>
        )}
      </div>
    </>
  )
}
