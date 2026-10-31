// What an owner sees for one product: the price now, a price to try, and roughly how much would sell at each.
//
// Honest by construction. The in-app estimate is how this shop's own sales moved with its own prices, not a
// controlled test, so the "price to try" is only ever a small step (TRIAL_STEP_PCT) and is called a trial.
// When the history cannot tell whether a rise adds or loses money, the verdict is "test" and the trial is
// framed as a way to find out, never as the price the owner "should" charge.

import { describe, type ProductElasticity } from './stats/elasticity'
import { TRIAL_STEP_PCT, verdictFor, type Verdict } from './verdict'
import type { HistoryRow } from './stats/price-history'

/** Recent prices decide "now": the last two weeks, weighted by units sold. */
export const NOW_WINDOW_DAYS = 14
/** Weekly sales are read from the last four weeks. */
export const RATE_WINDOW_DAYS = 28

const DAY_MS = 86_400_000
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)

export type UnitsRange = { mid: number; low: number; high: number }

export type Plan = {
  product: string
  verdict: Verdict
  /** keep: leave the price; try: a small rise that looks safe; test: a small rise as a deliberate test. */
  action: 'keep' | 'try' | 'test'
  /** Recent price and weekly sales, from the price history. Null when no recent rows could be read. */
  now: { price: number; weekly_units: number; as_of: string } | null
  trial: { price: number; pct: number } | null
  /** Weekly units at the trial price. Null when there is no trial or the data cannot support a figure. */
  units: UnitsRange | null
  elasticity: { value: number; low: number; high: number } | null
  days: number
  changes_counted: number | null
  changes_total: number | null
}

export function money(p: number): string {
  if (!Number.isFinite(p)) return '0'
  if (p >= 100) return Math.round(p).toLocaleString('en-US')
  if (p >= 1) return (Math.round(p * 100) / 100).toFixed(2)
  return Number(p.toPrecision(2)).toString()
}

export function perWeek(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  return n >= 10 ? Math.round(n).toLocaleString('en-US') : (Math.round(n * 10) / 10).toString()
}

/** Price and weekly sales from the end of the history. */
export function recentLevel(rows: HistoryRow[]): Plan['now'] {
  const usable = rows.filter((r) => Number.isFinite(r.price) && r.price > 0 && Number.isFinite(r.units) && r.units >= 0 && !Number.isNaN(dayNumber(r.observed_on)))
  if (!usable.length) return null
  const lastDay = Math.max(...usable.map((r) => dayNumber(r.observed_on)))
  const lastDate = usable.find((r) => dayNumber(r.observed_on) === lastDay)!.observed_on

  const priceRows = usable.filter((r) => dayNumber(r.observed_on) > lastDay - NOW_WINDOW_DAYS)
  const units = priceRows.reduce((s, r) => s + r.units, 0)
  const price = units > 0 ? priceRows.reduce((s, r) => s + r.price * r.units, 0) / units : priceRows.reduce((s, r) => s + r.price, 0) / priceRows.length

  const firstDay = Math.min(...usable.map((r) => dayNumber(r.observed_on)))
  const window = Math.min(RATE_WINDOW_DAYS, lastDay - firstDay + 1)
  const sold = usable.filter((r) => dayNumber(r.observed_on) > lastDay - window).reduce((s, r) => s + r.units, 0)
  return { price, weekly_units: (sold / window) * 7, as_of: lastDate }
}

export function planFor(p: ProductElasticity, rows: HistoryRow[]): Plan {
  const verdict = verdictFor(p)
  const now = recentLevel(rows)
  const elasticity =
    p.elasticity !== null && p.ci_low !== null && p.ci_high !== null ? { value: p.elasticity, low: p.ci_low, high: p.ci_high } : null
  const base = {
    product: p.product,
    verdict,
    elasticity,
    days: p.n,
    changes_counted: p.changes_counted ?? null,
    changes_total: p.changes_total ?? null,
  }

  if (verdict.kind === 'hold') return { ...base, action: 'keep', now, trial: null, units: null }

  const action = verdict.kind === 'try_rise' ? 'try' : 'test'
  if (!now) return { ...base, action, now, trial: null, units: null }

  const factor = 1 + TRIAL_STEP_PCT / 100
  const trial = { price: now.price * factor, pct: TRIAL_STEP_PCT }
  // Constant-elasticity read: units change by factor^elasticity. The range comes from the elasticity range.
  const units = elasticity
    ? {
        mid: now.weekly_units * factor ** elasticity.value,
        low: now.weekly_units * factor ** Math.min(elasticity.low, elasticity.high),
        high: now.weekly_units * factor ** Math.max(elasticity.low, elasticity.high),
      }
    : null
  return { ...base, action, now, trial, units }
}

// ---------------------------------------------------------------------------------------------------
// The chat. Every answer is built from the plan, so every number in it is a number the plan holds.

export type WhyQuestion = 'why_price' | 'how_many' | 'how_sure' | 'next_step'

export const QUESTIONS: { id: WhyQuestion; label: string }[] = [
  { id: 'why_price', label: 'Why this price?' },
  { id: 'how_many', label: 'How many could I sell?' },
  { id: 'how_sure', label: 'How sure are you?' },
  { id: 'next_step', label: 'What should I do first?' },
]

const KEYWORDS: [WhyQuestion, RegExp][] = [
  ['how_many', /\b(how many|how much (?:could|can|would|will)|units?|sell(?:ing)? (?:at|per)|sales|volume|per week|a week)\b/i],
  ['how_sure', /\b(sure|certain|confiden|accura|reliab|trust|evidence|proof|proven|risk|range)\b/i],
  ['next_step', /\b(first|next|start|should i do|what do i do|how do i|test|trial|try)\b/i],
  ['why_price', /\b(why|reason|explain|price|charge|raise|rise|lower|cut|drop)\b/i],
]

/** Maps free text to one of the four questions, or null when it is something else. */
export function classify(text: string): WhyQuestion | null {
  const t = text.trim()
  if (!t) return null
  for (const [q, re] of KEYWORDS) if (re.test(t)) return q
  return null
}

export function whatIcanAnswerFor(product: string): string {
  const list = QUESTIONS.map((q) => `"${q.label}"`).join(', ')
  return `I can answer questions about ${product}'s price from your own numbers. Try ${list}.`
}

export function priceLine(plan: Plan): string {
  if (!plan.now) return 'We could not read the recent prices for this product.'
  if (plan.action === 'keep') return `Keep it at ${money(plan.now.price)}.`
  return `Your price now is ${money(plan.now.price)}. A price to try is ${money(plan.trial!.price)}, which is ${plan.trial!.pct}% higher.`
}

export function answer(question: WhyQuestion, plan: Plan): string {
  const { verdict, now, trial, units, elasticity } = plan

  if (question === 'why_price') {
    if (!now) return `${verdict.reason} We could not read the recent prices, so there is no price to suggest yet.`
    const head = plan.action === 'keep' ? `Keep it at ${money(now.price)}.` : priceLine(plan)
    const framing =
      plan.action === 'test'
        ? ' This is a way to find out, not a price we are sure about.'
        : plan.action === 'try'
          ? ' It is a small trial, so you can compare with the weeks before.'
          : ''
    return `${head} ${verdict.reason}${framing}`
  }

  if (question === 'how_many') {
    if (!now) return 'We could not read the recent sales for this product, so we cannot say how many you would sell.'
    const here = `At your price now you sell about ${perWeek(now.weekly_units)} a week.`
    if (plan.action === 'keep') return `${here} We suggest keeping the price, so that is what to expect.`
    if (!units || !trial) return `${here} Your history is not clear enough to say how many you would sell at a different price.`
    const rough = plan.action === 'test' ? ' This is a rough guess because the history is thin.' : ''
    return `${here} At ${money(trial.price)} you would likely sell between ${perWeek(units.low)} and ${perWeek(units.high)} a week, best guess ${perWeek(units.mid)}.${rough} It comes from how this product sold in your own history, not a promise.`
  }

  if (question === 'how_sure') {
    const parts: string[] = []
    if (plan.changes_counted !== null && plan.changes_total !== null) {
      parts.push(`${plan.changes_counted} of ${plan.changes_total} price changes counted as evidence. It takes 3.`)
    }
    if (elasticity) {
      parts.push(`${describe(elasticity.value)} The range behind that is ${elasticity.low.toFixed(2)} to ${elasticity.high.toFixed(2)}.`)
    }
    parts.push(
      'This comes from how your own sales moved when your price moved. It is not a controlled test, so a promotion, a holiday or a rival can look like a price effect.',
    )
    return parts.join(' ')
  }

  // next_step
  if (plan.action === 'keep') return 'Nothing to change for now. Check again after your next upload.'
  const step = verdict.step ?? 'Change the price by a few percent, keep it for three weeks, then upload again.'
  return trial ? `${step} A good first move is ${money(trial.price)}.` : step
}

/** The same numbers as plain facts, for checking anything a language model writes about this product. */
export function planFacts(plan: Plan): { id: string; text: string }[] {
  const facts: { id: string; text: string }[] = [{ id: 'verdict', text: `${plan.verdict.headline}. ${plan.verdict.reason}` }]
  if (plan.now) facts.push({ id: 'now', text: `Price now ${money(plan.now.price)}. Weekly sales about ${perWeek(plan.now.weekly_units)}.` })
  if (plan.trial) facts.push({ id: 'trial', text: `Price to try ${money(plan.trial.price)}, ${plan.trial.pct}% higher.` })
  if (plan.units) facts.push({ id: 'units', text: `At the price to try: between ${perWeek(plan.units.low)} and ${perWeek(plan.units.high)} a week, best guess ${perWeek(plan.units.mid)}.` })
  if (plan.elasticity) facts.push({ id: 'elasticity', text: `Elasticity ${plan.elasticity.value.toFixed(2)}, range ${plan.elasticity.low.toFixed(2)} to ${plan.elasticity.high.toFixed(2)}, from ${plan.days} days of sales. ${describe(plan.elasticity.value)}` })
  if (plan.changes_counted !== null && plan.changes_total !== null) facts.push({ id: 'changes', text: `${plan.changes_counted} of ${plan.changes_total} price changes counted as evidence. It takes 3.` })
  if (plan.verdict.step) facts.push({ id: 'step', text: plan.verdict.step })
  return facts
}
