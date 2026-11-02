import { Icon } from '@/app/_ui/icons'
import type { Runway as RunwayData } from '@/lib/view'

/** Four steps from typical numbers to your own, with a bar and what unlocks next. */
export function Runway({ runway }: { runway: RunwayData }) {
  return (
    <section aria-labelledby="runway-heading" className="mb-10 rounded-3xl border border-stone-200 bg-white p-5 sm:p-6">
      <h2 id="runway-heading" className="font-serif text-2xl sm:text-3xl">
        How well we know your shop
      </h2>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={runway.percent}
        aria-valuetext={`${runway.percent} percent`}
        aria-labelledby="runway-heading"
        className="mt-4 h-2 overflow-hidden rounded-full bg-stone-200"
      >
        <div className="h-full rounded-full bg-stone-900" style={{ width: `${runway.percent}%` }} />
      </div>
      <ol className="mt-4 grid gap-3 sm:grid-cols-4">
        {runway.steps.map((s) => (
          <li key={s.key} className={`flex items-start gap-2 text-sm leading-snug ${s.reached ? 'text-stone-900' : 'text-stone-600'}`}>
            <span
              aria-hidden="true"
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                s.reached ? 'bg-stone-900 text-white' : 'border border-dashed border-stone-400'
              }`}
            >
              {s.reached && <Icon name="check" className="h-3 w-3" />}
            </span>
            <span>
              {s.label}
              <span className="sr-only">{s.reached ? ' (reached)' : ' (not yet)'}</span>
              {s.key === runway.current && <span className="sr-only"> (you are here)</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-sm leading-relaxed text-stone-700">{runway.next_unlock}</p>
    </section>
  )
}
