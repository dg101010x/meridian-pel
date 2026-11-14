import { focusRing } from '@/app/_ui/brand'
import type { ViewPayload } from '@/lib/view'
import { PriceCard, type Approve } from './price-card'

const SHOWN = 3
const SUMMARY = `inline-flex min-h-11 cursor-pointer items-center rounded-full px-2 font-semibold text-stone-900 ${focusRing}`

/** The summary line, the first few ideas, and the rest tucked away. Held ideas never get an Approve. */
export function Ideas({ view, approve }: { view: ViewPayload; approve?: Approve }) {
  const rest = view.inbox.slice(SHOWN)
  return (
    <section aria-labelledby="ideas-heading" className="mb-10">
      <h2 id="ideas-heading" className="font-serif text-3xl sm:text-4xl">
        Your price ideas
      </h2>
      <p className="mt-2 max-w-2xl leading-relaxed text-stone-700">{view.summary_line}</p>

      {view.inbox.length > 0 && (
        <ul role="list" className="mt-6 space-y-4">
          {view.inbox.slice(0, SHOWN).map((r) => (
            <PriceCard key={r.id} rec={r} approve={approve} />
          ))}
        </ul>
      )}

      {rest.length > 0 && (
        <details className="mt-4">
          <summary className={SUMMARY}>
            {rest.length} more {rest.length === 1 ? 'idea' : 'ideas'}
          </summary>
          <ul role="list" className="mt-3 space-y-4">
            {rest.map((r) => (
              <PriceCard key={r.id} rec={r} approve={approve} />
            ))}
          </ul>
        </details>
      )}

      {view.held.length > 0 && (
        <details className="mt-4">
          <summary className={SUMMARY}>Prices we&apos;d leave alone</summary>
          <ul role="list" className="mt-3 space-y-4">
            {view.held.map((r) => (
              <PriceCard key={r.id} rec={r} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
