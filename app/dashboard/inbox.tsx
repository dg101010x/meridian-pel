'use client'

import { useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import type { ViewPayload } from '@/lib/view'
import { RecommendationCard } from './recommendation-card'

const SHOWN = 3
const SUMMARY = `inline-flex min-h-11 cursor-pointer items-center rounded-full px-2 font-semibold text-stone-900 ${focusRing}`

/** The summary line, the first few ideas, and the rest tucked away. "Not now" only hides a card for this visit. */
export function Inbox({ view }: { view: ViewPayload }) {
  const [hidden, setHidden] = useState<string[]>([])
  const dismiss = (id: string) => setHidden((h) => [...h, id])
  const ideas = view.inbox.filter((r) => !hidden.includes(r.id))
  const held = view.held.filter((r) => !hidden.includes(r.id))
  const rest = ideas.slice(SHOWN)

  return (
    <section aria-labelledby="inbox-heading" className="mb-10">
      <h2 id="inbox-heading" className="font-serif text-3xl sm:text-4xl">
        Your price ideas
      </h2>
      <p className="mt-2 max-w-2xl leading-relaxed text-stone-700">{view.summary_line}</p>

      {ideas.length > 0 && (
        <ul role="list" className="mt-6 space-y-4">
          {ideas.slice(0, SHOWN).map((r) => (
            <RecommendationCard key={r.id} rec={r} onDismiss={dismiss} />
          ))}
        </ul>
      )}

      {rest.length > 0 && (
        <details className="mt-4">
          <summary className={SUMMARY}>{rest.length} more {rest.length === 1 ? 'idea' : 'ideas'}</summary>
          <ul role="list" className="mt-3 space-y-4">
            {rest.map((r) => (
              <RecommendationCard key={r.id} rec={r} onDismiss={dismiss} />
            ))}
          </ul>
        </details>
      )}

      {held.length > 0 && (
        <details className="mt-4">
          <summary className={SUMMARY}>Prices we&apos;d leave alone</summary>
          <ul role="list" className="mt-3 space-y-4">
            {held.map((r) => (
              <RecommendationCard key={r.id} rec={r} onDismiss={dismiss} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
