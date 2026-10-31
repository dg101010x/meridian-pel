'use client'

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { QUESTIONS, answer, classify, money, perWeek, planFor, whatIcanAnswerFor, type Plan, type WhyQuestion } from '@/lib/plan'
import type { ProductElasticity } from '@/lib/stats/elasticity'
import { buildHistory, type HistoryRow, type PriceHistory } from '@/lib/stats/price-history'
import { KIND_STYLE, PriceHistoryStrip } from './reaction'

type LoadHistory = (product: string) => Promise<HistoryRow[]>
/** Free-text questions go to the server. Null in the sample shop, where nothing is stored. */
export type Ask = ((product: string, question: string) => Promise<string>) | null

// ---------------------------------------------------------------------------------------------------
// Pick products first; nothing is shown until the owner chooses.

export function ProductPicker({ products, loadHistory, ask }: { products: ProductElasticity[]; loadHistory: LoadHistory; ask: Ask }) {
  const [selected, setSelected] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const searchId = useId()

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? products.filter((p) => p.product.toLowerCase().includes(q)) : products
  }, [products, query])

  const toggle = (name: string) => setSelected((s) => (s.includes(name) ? s.filter((x) => x !== name) : [...s, name]))
  const byName = useMemo(() => new Map(products.map((p) => [p.product, p])), [products])

  return (
    <div className="mt-6">
      <label htmlFor={searchId} className="block text-sm font-semibold text-stone-900">
        Pick the products you want to look at
      </label>
      <p className="mt-1 text-sm text-stone-600" aria-live="polite">
        {selected.length === 0 ? `${products.length} products. Nothing is shown until you pick.` : `${selected.length} picked.`}
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => setSelected([])}
            className={`ml-2 inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-stone-800 underline hover:bg-stone-100 ${focusRing}`}
          >
            Clear
          </button>
        )}
      </p>

      {products.length > 6 && (
        <input
          id={searchId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name"
          className={`mt-2 min-h-11 w-full max-w-md rounded-full border border-stone-300 bg-white px-4 text-sm ${focusRing}`}
        />
      )}

      <ul role="list" className="mt-3 flex max-h-56 flex-wrap gap-2 overflow-y-auto">
        {shown.map((p) => {
          const on = selected.includes(p.product)
          return (
            <li key={p.product}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggle(p.product)}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold ${focusRing} ${
                  on ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-900 hover:bg-stone-50'
                }`}
              >
                {on && <Icon name="check" className="h-3.5 w-3.5" />}
                {p.product}
              </button>
            </li>
          )
        })}
        {shown.length === 0 && <li className="text-sm text-stone-600">No product matches that.</li>}
      </ul>

      {selected.length > 0 && (
        <ul role="list" className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          {selected.map((name) => {
            const p = byName.get(name)
            return p ? <PlanCard key={name} p={p} loadHistory={loadHistory} ask={ask} onRemove={() => toggle(name)} /> : null
          })}
        </ul>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------
// One product: the price now, a price to try, roughly how much sells at each.

type Loaded = { state: 'loading' } | { state: 'error' } | { state: 'ready'; plan: Plan; history: PriceHistory }

function PlanCard({ p, loadHistory, ask, onRemove }: { p: ProductElasticity; loadHistory: LoadHistory; ask: Ask; onRemove: () => void }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [why, setWhy] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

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

  const plan = loaded.state === 'ready' ? loaded.plan : null
  const history = loaded.state === 'ready' ? loaded.history : null
  const kind = plan ? KIND_STYLE[plan.verdict.kind] : null

  return (
    <li className="flex min-w-0 flex-col rounded-2xl border border-stone-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-stone-900">{p.product}</h3>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${p.product}`}
          className={`-mr-2 -mt-2 inline-flex h-11 w-11 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100 ${focusRing}`}
        >
          <Icon name="x" className="h-4 w-4" />
        </button>
      </div>

      {loaded.state === 'loading' && <p className="mt-3 text-sm text-stone-600">Reading the recent prices</p>}
      {loaded.state === 'error' && <p className="mt-3 text-sm text-red-800">The price history did not load. Remove this product and pick it again.</p>}

      {plan && kind && (
        <>
          {plan.now ? (
            <div className="mt-3 grid grid-cols-2 gap-3">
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

          <p className={`mt-3 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${kind.chip}`}>
            <Icon name={kind.icon} className="h-3.5 w-3.5" />
            {kind.label}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={why}
              onClick={() => setWhy((w) => !w)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}
            >
              <Icon name="sparkle" className="h-4 w-4" />
              {why ? 'Close the chat' : 'Why?'}
            </button>
            <button
              type="button"
              aria-expanded={showHistory}
              onClick={() => setShowHistory((s) => !s)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100 ${focusRing}`}
            >
              <Icon name="chevron" className={`h-4 w-4 transition-transform motion-reduce:transition-none ${showHistory ? 'rotate-90' : ''}`} />
              Price history
            </button>
          </div>

          {why && <WhyChat key={p.product} plan={plan} ask={ask} />}
          {showHistory && history && <PriceHistoryStrip product={p.product} history={history} />}
        </>
      )}
    </li>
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

// ---------------------------------------------------------------------------------------------------
// The Why chat. It opens on the first answer, offers the four questions, and takes typed questions.
// Nothing is stored: closing it forgets the conversation.

type Message = { from: 'you' | 'meridian'; text: string }

function WhyChat({ plan, ask }: { plan: Plan; ask: Ask }) {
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
    if (!ask) return push({ from: 'meridian', text: whatIcanAnswerFor(plan.product) })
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
