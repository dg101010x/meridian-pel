'use client'

import Link from 'next/link'
import { useId, useMemo, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { BADGE_CLASS, TONE } from '@/app/dashboard/tone'
import { GROUP_NOTE, GROUP_TITLE, groupRows, type ProductRow } from './group'

export const productHref = (businessId: string, product: string) => `/b/${businessId}/products/${encodeURIComponent(product)}`

/** The searchable, grouped list. Rows are plain links to each product's page. */
export function ProductList({ businessId, rows }: { businessId: string; rows: ProductRow[] }) {
  const [query, setQuery] = useState('')
  const searchId = useId()
  const groups = useMemo(() => groupRows(rows, query), [rows, query])

  return (
    <div>
      <label htmlFor={searchId} className="sr-only">
        Search products by name
      </label>
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search products by name"
        className={`min-h-11 w-full max-w-md rounded-full border border-stone-300 bg-white px-4 text-sm ${focusRing}`}
      />
      <p className="mt-2 text-sm text-stone-600" aria-live="polite">
        {query.trim() ? `${groups.reduce((n, g) => n + g.rows.length, 0)} of ${rows.length} products` : `${rows.length} ${rows.length === 1 ? 'product' : 'products'}`}
      </p>

      {groups.length === 0 && <p className="mt-6 rounded-2xl border border-stone-200 bg-white p-6 text-stone-700">No product matches that.</p>}

      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`group-${g.key}`} className="mt-8">
          <h2 id={`group-${g.key}`} className="font-serif text-2xl">
            {GROUP_TITLE[g.key]} <span className="font-sans text-base text-stone-600">({g.rows.length})</span>
          </h2>
          <p className="mt-1 text-sm text-stone-600">{GROUP_NOTE[g.key]}</p>
          <ul role="list" className="mt-3 divide-y divide-stone-200 overflow-hidden rounded-2xl border border-stone-200 bg-white">
            {g.rows.map((r) => (
              <li key={`${r.group}-${r.product}`}>
                <Link
                  href={productHref(businessId, r.product)}
                  className={`flex min-h-11 items-center gap-4 px-4 py-4 hover:bg-stone-50 sm:px-5 ${focusRing}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="font-semibold text-stone-900">{r.product}</span>
                      <span className={`${BADGE_CLASS} ${TONE[r.badge.tone].chip}`}>{r.badge.text}</span>
                    </span>
                    <span className="mt-1.5 block text-sm leading-relaxed text-stone-700">{r.headline}</span>
                    {r.evidence && <span className="mt-1 block text-xs text-stone-600">{r.evidence}</span>}
                  </span>
                  <Icon name="chevron" className="h-4 w-4 shrink-0 text-stone-500" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
