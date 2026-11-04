'use client'

// One product's plan: the price now, a price to try, the price history strip and the Why chat.
// Mirrors the product card on the dashboard picker, laid out for a page of its own.

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { KIND_STYLE, PriceHistoryStrip } from '@/app/dashboard/reaction'
import { QUESTIONS, answer, classify, money, perWeek, planFor, type Plan, type WhyQuestion } from '@/lib/plan'
import type { ProductElasticity } from '@/lib/stats/elasticity'
import { buildHistory, type HistoryRow, type PriceHistory } from '@/lib/stats/price-history'

type Loaded = { state: 'loading' } | { state: 'error' } | { state: 'ready'; plan: Plan; history: PriceHistory }

export function PlanPanel({
  p,
  loadHistory,
  ask,
}: {
  p: ProductElasticity
  loadHistory: (product: string) => Promise<HistoryRow[]>
  ask: (product: string, question: string) => Promise<string>
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [why, setWhy] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadHistory(p.product).then(
      (rows) => !cancelled && setLoaded({ state: 'ready', plan: planFor(p, rows), history: buildHistory(rows) }),
      () => !cancelled && setLoaded({ state: 'error' }),
    )
    return () => {
      cancelled = true
    }
  }, [p, loadHistory])

  if (loaded.state === 'loading') return <p aria-live="polite" className="text-stone-700">Reading the recent prices</p>
  if (loaded.state === 'error') return <p role="alert" className="text-red-800">The price history did not load. Refresh the page to try again.</p>

  const { plan, history } = loaded
  const kind = KIND_STYLE[plan.verdict.kind]

  return (
    <div className="space-y-6">
      <section aria-labelledby="plan-heading" className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
        <h2 id="plan-heading" className="font-serif text-2xl">
          The plan
        </h2>
        {plan.now ? (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Figure label="Your price now" value={money(plan.now.price)} note={`about ${perWeek(plan.now.weekly_units)} a week`} />
            {plan.trial ? (
              <Figure
                label={plan.action === 'try' ? 'A price to try' : 'A price to test'}
                value={money(plan.trial.price)}
                note={
                  plan.units
                    ? `likely ${perWeek(plan.units.low)} to ${perWeek(plan.units.high)} a week${plan.action === 'test' ? ', a rough guess' : ''}`
                    : 'not enough history to estimate sales'
                }
                emphasis
              />
            ) : (
              <Figure label="Keep it at" value={money(plan.now.price)} note="a rise would probably cost you sales" emphasis />
            )}
          </div>
        ) : (
          <p className="mt-3 text-sm text-stone-700">We could not read the recent prices for this product.</p>
        )}
        <p className={`mt-4 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${kind.chip}`}>
          <Icon name={kind.icon} className="h-3.5 w-3.5" />
          {kind.label}
        </p>
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={why}
            onClick={() => setWhy((w) => !w)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}
          >
            <Icon name="sparkle" className="h-4 w-4" />
            {why ? 'Close the chat' : 'Why?'}
          </button>
        </div>
        {why && <WhyChat key={p.product} plan={plan} ask={ask} />}
      </section>

      <section aria-labelledby="history-heading" className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
        <h2 id="history-heading" className="font-serif text-2xl">
          Price history
        </h2>
        <PriceHistoryStrip product={p.product} history={history} />
      </section>
    </div>
  )
}

function Figure({ label, value, note, emphasis = false }: { label: string; value: string; note: string; emphasis?: boolean }) {
  return (
    <div className={`rounded-xl p-3 ${emphasis ? 'bg-stone-100' : 'bg-stone-50'}`}>
      <p className="text-xs font-medium uppercase tracking-wider text-stone-600">{label}</p>
      <p className="mt-1 font-serif text-3xl leading-none text-stone-900">{value}</p>
      <p className="mt-1.5 text-xs leading-snug text-stone-700">{note}</p>
    </div>
  )
}

// The Why chat: opens on the first answer, offers the four questions, takes typed questions. Nothing is stored.

type Message = { from: 'you' | 'meridian'; text: string }

function WhyChat({ plan, ask }: { plan: Plan; ask: (product: string, question: string) => Promise<string> }) {
  const [messages, setMessages] = useState<Message[]>([{ from: 'meridian', text: answer('why_price', plan) }])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const region = useRef<HTMLDivElement>(null)
  const inputId = useId()

  useEffect(() => {
    region.current?.focus()
  }, [])

  const push = (m: Message) => setMessages((all) => [...all, m])

  const say = (question: WhyQuestion, label: string) => {
    push({ from: 'you', text: label })
    push({ from: 'meridian', text: answer(question, plan) })
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const q = text.trim()
    if (!q || busy) return
    setText('')
    push({ from: 'you', text: q })
    const known = classify(q)
    if (known) return push({ from: 'meridian', text: answer(known, plan) })
    setBusy(true)
    try {
      push({ from: 'meridian', text: await ask(plan.product, q) })
    } catch {
      push({ from: 'meridian', text: 'That did not go through. Try one of the questions above.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={region} tabIndex={-1} role="region" aria-label={`Why, for ${plan.product}`} className={`mt-4 rounded-xl border border-stone-200 bg-stone-50 p-4 ${focusRing}`}>
      <ul role="list" aria-live="polite" className="space-y-2">
        {messages.map((m, i) => (
          <li
            key={i}
            className={`max-w-[92%] break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
              m.from === 'you' ? 'ml-auto bg-stone-900 text-white' : 'bg-white text-stone-800'
            }`}
          >
            <span className="sr-only">{m.from === 'you' ? 'You: ' : 'Meridian: '}</span>
            {m.text}
          </li>
        ))}
        {busy && <li className="text-sm text-stone-600">Thinking</li>}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2">
        {QUESTIONS.map((q) => (
          <button
            key={q.id}
            type="button"
            onClick={() => say(q.id, q.label)}
            className={`min-h-11 rounded-full border border-stone-300 bg-white px-3.5 text-sm font-semibold text-stone-900 hover:bg-stone-100 ${focusRing}`}
          >
            {q.label}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-3 flex gap-2">
        <label htmlFor={inputId} className="sr-only">
          Ask your own question about {plan.product}
        </label>
        <input
          id={inputId}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder="Ask something else"
          className={`min-h-11 min-w-0 flex-1 rounded-full border border-stone-300 bg-white px-4 text-sm ${focusRing}`}
        />
        <button
          type="submit"
          disabled={!text.trim() || busy}
          className={`min-h-11 rounded-full bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-700 disabled:opacity-40 ${focusRing}`}
        >
          Send
        </button>
      </form>
      <p className="mt-2 text-xs text-stone-600">Answers use only your own numbers for this product. This chat is not saved.</p>
    </div>
  )
}
