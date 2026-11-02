import type { Guard, ViewPayload } from '@/lib/view'
import { BADGE_CLASS, TONE } from './tone'

/** How shoppers react to price across the shop, any benchmark note, and checks that are still waiting. */
export function PricePoints({ view }: { view: ViewPayload }) {
  const { price_points: panel, benchmark_note: note, waiting } = view
  if (!panel && !note && waiting.length === 0) return null
  return (
    <section aria-labelledby="price-points-heading" className="mb-10 space-y-4">
      {panel && (
        <div className={`rounded-3xl border p-5 sm:p-6 ${TONE[panel.badge.tone].card}`}>
          <p className={`${BADGE_CLASS} ${TONE[panel.badge.tone].chip}`}>{panel.badge.text}</p>
          <h2 id="price-points-heading" className="mt-3 font-serif text-2xl sm:text-3xl">
            {panel.title}
          </h2>
          <p className="mt-2 max-w-3xl leading-relaxed text-stone-800">{panel.body}</p>
        </div>
      )}
      {!panel && (
        <h2 id="price-points-heading" className="sr-only">
          Price reaction
        </h2>
      )}
      {note && <p className="max-w-3xl rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-4 text-sm leading-relaxed text-stone-700">{note}</p>}
      {waiting.length > 0 && (
        <ul role="list" className="space-y-2">
          {waiting.map((g) => (
            <Waiting key={g.code} guard={g} />
          ))}
        </ul>
      )}
    </section>
  )
}

function Waiting({ guard }: { guard: Guard }) {
  return (
    <li className="text-sm leading-relaxed text-stone-600">
      <span className="font-semibold text-stone-700">{guard.title}.</span> {guard.body}
      {guard.unlock_hint && <> {guard.unlock_hint}</>}
    </li>
  )
}
