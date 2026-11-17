import { useId, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { BADGE_CLASS, TONE } from '@/app/dashboard/tone'
import { safetyLine, type MarginBounds, type Money, type Recommendation } from '@/lib/view'

export const APPROVE_LABEL = 'Approve (coming next)'
export const APPROVE_NOTE = 'Nothing is changed in Square. Approving prices comes in the next step.'

export const CONFIRM_TEXT = 'Meridian will change this price in your Square catalog. You can change it back in Square at any time.'

export type ApproveResult = { ok: true; already: boolean } | { ok: false; message: string }
/** Sends the owner's approval of one idea to the server. Absent while write-back is switched off. */
export type Approve = (recId: string) => Promise<ApproveResult>

/**
 * One price idea. Copied from the demo card so the demo stays untouched. Without `approve` (write-back switched
 * off) the primary action is a disabled Approve and nothing changes in Square. With it, Approve asks for a
 * confirmation that shows the old and new price, then writes the price to Square.
 */
export function PriceCard({ rec, approve }: { rec: Recommendation; approve?: Approve }) {
  const headingId = useId()
  const noteId = useId()
  const { guard, bounds } = rec
  const tone = TONE[guard ? 'blue' : rec.badge.tone]
  const money = rec.profit_per_week ?? rec.revenue_per_week
  const moneyCaption = rec.profit_per_week ? 'Profit per week' : 'Revenue per week'
  const showButton = rec.primary_action !== 'none'

  return (
    <li>
      <article aria-labelledby={headingId} className={`rounded-3xl border p-5 sm:p-6 ${tone.card}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="font-semibold text-stone-900">{rec.product}</p>
          <p className={`${BADGE_CLASS} ${TONE[rec.badge.tone].chip}`}>{rec.badge.text}</p>
        </div>
        <h3 id={headingId} className="mt-3 font-serif text-2xl leading-snug sm:text-3xl">
          {rec.headline}
        </h3>

        {(money || rec.units_per_week) && (
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            {money && <Figure caption={moneyCaption} money={money} />}
            {rec.units_per_week && <Figure caption="Units per week" money={rec.units_per_week} />}
          </dl>
        )}

        <SafetyLine bounds={bounds} barClass={TONE.green.bar} />

        {guard && (
          <div className="mt-5 rounded-2xl bg-blue-50 p-4 text-blue-900">
            <p className="font-semibold">{guard.title}</p>
            <p className="mt-1 text-sm leading-relaxed">{guard.body}</p>
            {guard.unlock_hint && <p className="mt-2 text-sm leading-relaxed">{guard.unlock_hint}</p>}
          </div>
        )}

        {(!guard || rec.why !== guard.body) && <p className="mt-5 leading-relaxed text-stone-800">{rec.why}</p>}
        <p className="mt-2 text-sm leading-relaxed text-stone-600">{rec.how_sure}</p>

        {rec.facts.length > 0 && (
          <details className="mt-4">
            <summary className={`inline-flex min-h-11 cursor-pointer items-center rounded-full px-2 text-sm font-semibold text-stone-800 ${focusRing}`}>
              Why?
            </summary>
            <ul className="mt-2 space-y-2">
              {rec.facts.map((f) => (
                <li key={f.id} className="flex gap-3 text-sm leading-relaxed text-stone-700">
                  <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {showButton && approve && rec.kind !== 'hold' && !guard && <ApproveFlow rec={rec} approve={approve} />}

        {showButton && !approve && (
          <div className="mt-4">
            <button
              type="button"
              disabled
              aria-describedby={noteId}
              className="inline-flex min-h-11 cursor-not-allowed items-center rounded-full bg-stone-200 px-5 text-sm font-semibold text-stone-600"
            >
              {APPROVE_LABEL}
            </button>
            <p id={noteId} className="mt-2 text-sm leading-relaxed text-stone-600">
              {APPROVE_NOTE}
            </p>
          </div>
        )}
      </article>
    </li>
  )
}

type Phase = { step: 'idle' } | { step: 'confirm' } | { step: 'sending' } | { step: 'done' } | { step: 'error'; message: string }

function ApproveFlow({ rec, approve }: { rec: Recommendation; approve: Approve }) {
  const [phase, setPhase] = useState<Phase>({ step: 'idle' })
  const from = rec.bounds.current_price.toFixed(2)
  const to = rec.bounds.proposed_price.toFixed(2)
  const blocked = rec.bounds.stays_above_floor === false

  async function send() {
    setPhase({ step: 'sending' })
    try {
      const r = await approve(rec.id)
      setPhase(r.ok ? { step: 'done' } : { step: 'error', message: r.message })
    } catch {
      setPhase({ step: 'error', message: 'We could not reach the server. Check your connection and try again.' })
    }
  }

  const primary = `inline-flex min-h-11 items-center rounded-full bg-stone-900 px-5 text-sm font-semibold text-white hover:bg-stone-700 disabled:opacity-60 ${focusRing}`
  const secondary = `inline-flex min-h-11 items-center rounded-full border border-stone-300 bg-white px-5 text-sm font-semibold text-stone-800 hover:bg-stone-100 ${focusRing}`

  if (phase.step === 'done') {
    return (
      <p role="status" className="mt-4 rounded-2xl bg-green-50 p-4 text-sm font-semibold text-green-900">
        Done. Square now charges {to} for {rec.product}.
      </p>
    )
  }
  return (
    <div className="mt-4">
      {phase.step === 'idle' || phase.step === 'error' ? (
        <button type="button" disabled={blocked} onClick={() => setPhase({ step: 'confirm' })} className={primary}>
          Approve: set {to} in Square
        </button>
      ) : (
        <div className="rounded-2xl border border-stone-300 bg-white p-4">
          <p className="font-semibold text-stone-900">
            Change {rec.product} from {from} to {to}?
          </p>
          <p className="mt-1 text-sm leading-relaxed text-stone-700">{CONFIRM_TEXT}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" onClick={send} disabled={phase.step === 'sending'} className={primary}>
              {phase.step === 'sending' ? 'Changing' : 'Yes, change it'}
            </button>
            <button type="button" onClick={() => setPhase({ step: 'idle' })} disabled={phase.step === 'sending'} className={secondary}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {phase.step === 'error' && (
        <p role="alert" className="mt-2 text-sm leading-relaxed text-orange-900">
          {phase.message}
        </p>
      )}
    </div>
  )
}

function Figure({ caption, money }: { caption: string; money: Money }) {
  return (
    <div className="rounded-2xl bg-stone-50 p-4">
      <dt className="text-xs font-medium uppercase tracking-wider text-stone-600">{caption}</dt>
      <dd className="mt-1 font-serif text-2xl tabular-nums sm:text-3xl">{money.label}</dd>
      <dd className="mt-1 text-xs text-stone-600">Likely range</dd>
    </div>
  )
}

const MARK = {
  floor: 'bg-stone-900',
  now: 'bg-stone-500',
  try: 'border-2 border-stone-900 bg-white',
}

/** Where the price floor, today's price and the suggested price sit. Without a floor, only the notice. */
function SafetyLine({ bounds, barClass }: { bounds: MarginBounds; barClass: string }) {
  const line = safetyLine(bounds)
  const breach = bounds.stays_above_floor === false
  if (!line) {
    return bounds.notice ? (
      <p className="mt-5 rounded-2xl border border-dashed border-stone-300 p-3 text-sm leading-relaxed text-stone-700">{bounds.notice}</p>
    ) : null
  }
  const span = { left: `${line.spanFromPct}%`, width: `${line.spanToPct - line.spanFromPct}%` }
  return (
    <figure className="mt-5" aria-label="Price floor, current price and suggested price">
      <div className="relative h-10">
        <div className="absolute inset-x-0 top-4 h-2 rounded-full bg-stone-200" />
        <div className={`absolute top-4 h-2 rounded-full ${breach ? 'bg-red-600' : barClass}`} style={span} />
        <span aria-hidden="true" className={`absolute top-2 h-6 w-1 -translate-x-1/2 rounded ${MARK.floor}`} style={{ left: `${line.floorPct}%` }} />
        <span aria-hidden="true" className={`absolute top-3.5 h-3 w-3 -translate-x-1/2 rounded-full ${MARK.now}`} style={{ left: `${line.currentPct}%` }} />
        <span aria-hidden="true" className={`absolute top-3 h-4 w-4 -translate-x-1/2 rounded-full ${MARK.try}`} style={{ left: `${line.proposedPct}%` }} />
      </div>
      <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums text-stone-700">
        <Key mark={`h-3 w-1 rounded ${MARK.floor}`} text={`Floor ${bounds.floor_price?.toFixed(2)}`} />
        <Key mark={`h-2.5 w-2.5 rounded-full ${MARK.now}`} text={`Now ${bounds.current_price.toFixed(2)}`} />
        <Key mark={`h-3 w-3 rounded-full ${MARK.try}`} text={`Try ${bounds.proposed_price.toFixed(2)}`} />
      </ul>
      {bounds.notice && (
        <figcaption className={`mt-2 text-sm leading-relaxed ${breach ? 'font-semibold text-red-800' : 'text-stone-700'}`}>{bounds.notice}</figcaption>
      )}
    </figure>
  )
}

function Key({ mark, text }: { mark: string; text: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden="true" className={`inline-block ${mark}`} />
      {text}
    </li>
  )
}
