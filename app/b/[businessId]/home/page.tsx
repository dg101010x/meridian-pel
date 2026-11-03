'use client'

import { Icon } from '@/app/_ui/icons'
import { Workspace } from '@/app/dashboard/workspace'
import { locationLabel } from '@/lib/business'
import { SCOPE_LABEL, choiceLabel, industryLabel, type ChoiceField } from '@/lib/industries'
import { useBusiness } from '../business-context'
import { InitialGuidance } from './initial-guidance'

export default function HomePage() {
  const { business } = useBusiness()
  const k = business.key_components ?? {}
  const details: [ChoiceField, string | null | undefined][] = [
    ['price_point', k.price_point],
    ['channel', k.channel],
    ['customer_type', k.customer_type],
    ['seasonality', k.seasonality],
    ['sku_count', k.sku_count],
  ]
  const chips = details
    .map(([field, value]) => choiceLabel(field, value))
    .filter((label): label is string => Boolean(label))
  if (k.seasonality === 'seasonal' && k.peak_months?.length) chips.push(`Busiest: ${k.peak_months.map((m) => m.slice(0, 3)).join(', ')}`)

  return (
    <>
      <section aria-labelledby="business-name" className="mb-10">
        <p className="text-xs font-bold uppercase tracking-widest text-orange-800">Your business</p>
        <h1 id="business-name" className="mt-2 font-serif text-5xl leading-tight sm:text-6xl">
          {business.name}
        </h1>
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-stone-600">
          <span className="inline-flex items-center gap-1.5">
            <Icon name="pin" className="h-4 w-4" />
            {locationLabel(business)}
          </span>
          <span aria-hidden="true">·</span>
          <span>{industryLabel(business.industry)}</span>
          <span aria-hidden="true">·</span>
          <span>{SCOPE_LABEL[business.competition_scope]}</span>
        </p>
        <blockquote className="mt-5 max-w-2xl border-l-2 border-stone-300 pl-4 font-serif text-xl italic leading-snug text-stone-700">
          &quot;{business.description}&quot;
        </blockquote>
        {chips.length > 0 && (
          <ul className="mt-5 flex flex-wrap gap-2" aria-label="Business details">
            {chips.map((chip) => (
              <li key={chip} className="rounded-full border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-700">
                {chip}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Workspace guidance={<InitialGuidance business={business} />} />
    </>
  )
}
