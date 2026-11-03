'use client'

import Link from 'next/link'
import { useMemo } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { parseView } from '@/lib/view'
import { useBusiness } from '../business-context'
import { PageHeader } from '../page-header'
import { productRows } from './group'
import { ProductList } from './product-list'

export default function ProductsPage() {
  const { business, measured, loaded } = useBusiness()
  const elasticity = measured.results.elasticity
  const rows = useMemo(
    () => productRows(parseView(elasticity?.engine?.view), elasticity?.products ?? null),
    [elasticity],
  )

  return (
    <>
      <PageHeader title="Products" description="Every product we have measured, grouped by what to do about its price. Open one to see its history and ask why." />

      {!loaded ? (
        <p aria-live="polite" className="text-stone-700">
          Reading your products
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
          <h2 className="font-serif text-2xl">No products yet</h2>
          <p className="mt-2 max-w-xl leading-relaxed text-stone-700">Upload your sales history and each product shows up here with a measured price reaction.</p>
          <Link
            href={`/b/${business.id}/data`}
            className={`mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-stone-900 px-5 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}
          >
            Go to Data
            <Icon name="arrow-right" className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <ProductList businessId={business.id} rows={rows} />
      )}

      <p className="mt-10 text-sm text-stone-600">Unit costs: coming next. You will be able to set one per product, and prices will then respect a floor.</p>
    </>
  )
}
