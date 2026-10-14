// The narrative over measured results. A language model may only restate facts we computed; every
// number in its reply must appear in those facts or the reply is thrown away for a template.

import { chat as defaultChat, type ChatMessage, type ChatOptions, type ChatResult } from '../ai/huggingface'
import type { Forecast } from '../stats/forecast'
import type { ElasticityResult } from '../stats/elasticity'
import { describe } from '../stats/elasticity'
import type { InventoryResult } from '../stats/inventory'

export const DATA_VALIDATOR_VERSION = 'data-v1'
export const DATA_TEMPLATE_MODEL = 'template-v1'

export type DataResults = {
  elasticity: ElasticityResult | null
  forecast: Forecast | null
  inventory: InventoryResult | null
}

export type Fact = { id: string; text: string }

export type DataGrounding = {
  scope: 'data'
  source: 'model' | 'template'
  fact_ids: string[]
  facts: string[]
  validator: string
  fallback_reason?: string
}

export type DataInsight = { points: string[]; source: 'model' | 'template'; model: string; grounding: DataGrounding }

const f2 = (n: number) => (Math.round(n * 100) / 100).toString()
const plain = (n: number) => Math.round(n).toString()

export function buildFacts(r: DataResults): Fact[] {
  const facts: Fact[] = []
  const e = r.elasticity
  if (e) {
    const measured = e.products.filter((p) => p.status === 'estimated')
    const uncertain = e.products.filter((p) => p.status === 'uncertain').length
    const insufficient = e.products.filter((p) => p.status === 'insufficient').length
    if (e.pooled && e.pooled.elasticity < 0) {
      facts.push({
        id: 'pooled',
        text: `Across ${e.pooled.products} products, price elasticity is ${f2(e.pooled.elasticity)} (range ${f2(e.pooled.ci_low)} to ${f2(e.pooled.ci_high)}). ${describe(e.pooled.elasticity)}`,
      })
    }
    for (const p of measured.slice(0, 3)) {
      facts.push({
        id: `product:${p.product}`,
        text: `${p.product}: elasticity ${f2(p.elasticity as number)} (range ${f2(p.ci_low as number)} to ${f2(p.ci_high as number)}) from ${p.n} days of sales. ${describe(p.elasticity as number)}`,
      })
    }
    facts.push({
      id: 'coverage',
      text: `${measured.length} products have a measured elasticity, ${uncertain} are uncertain and ${insufficient} do not have enough price changes to measure.`,
    })
  }
  const fc = r.forecast
  if (fc?.status === 'ok') {
    facts.push({
      id: 'forecast',
      text: `Expected sales over the next ${fc.horizon_days} days: about ${plain(fc.units)} units, likely between ${plain(fc.low)} and ${plain(fc.high)}, based on ${fc.weeks_used} weeks of history.`,
    })
  }
  const inv = r.inventory
  if (inv) {
    const c = inv.counts
    const parts: string[] = []
    if (c.out_of_stock) parts.push(`${c.out_of_stock} out of stock`)
    if (c.low) parts.push(`${c.low} running low`)
    if (c.reorder) parts.push(`${c.reorder} at or below their reorder point`)
    if (c.overstock) parts.push(`${c.overstock} with more than 60 days of stock`)
    facts.push({
      id: 'inventory',
      text: parts.length ? `Stock check: ${parts.join(', ')}.` : 'Stock check: nothing needs attention.',
    })
  }
  return facts
}

const SYSTEM_PROMPT = `You summarise measured pricing results for a small business owner.
You are given a numbered list of facts that were computed from their own sales data.

Rules:
- Write two to four plain sentences. No headings, no lists, no introduction.
- Use only the facts given. Every number you write must appear in the facts, written the same way.
- Do not add any other numbers, percentages, prices or dates.
- Never say a price change will cause a result. Say "goes with" or "tends to".
- If a fact says a result is uncertain or cannot be measured, say so plainly.
- Do not give advice that is not directly supported by a fact.`

export function buildMessages(facts: Fact[]): ChatMessage[] {
  const list = facts.map((f, i) => `${i + 1}. ${f.text}`).join('\n')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `Facts:\n${list}\n\nWrite the summary.` },
  ]
}

const NUMBER = /\d+(?:\.\d+)?/g
const CAUSAL = /\b(?:will|would) (?:cause|lead to|result in|increase|decrease|reduce|boost)\b|\bguarantee/i

const stripCommas = (s: string) => s.replace(/(\d),(?=\d{3}\b)/g, '$1')

export type Validation = { ok: true; points: string[] } | { ok: false; reason: string }

export function validateData(text: string, facts: Fact[]): Validation {
  const body = text.replace(/\*\*/g, '').trim()
  const sentences = body.split(/(?<=[.!?])\s+/).filter(Boolean)
  if (sentences.length < 1 || sentences.length > 6) return { ok: false, reason: `expected a short summary, got ${sentences.length} sentences` }
  if (body.length > 900) return { ok: false, reason: 'summary is too long' }

  const allowed = new Set(facts.flatMap((f) => stripCommas(f.text).match(NUMBER) ?? []))
  const invented = (stripCommas(body).match(NUMBER) ?? []).filter((n) => !allowed.has(n))
  if (invented.length) return { ok: false, reason: `mentions numbers not in the results: ${invented.slice(0, 3).join(', ')}` }
  if (CAUSAL.test(body)) return { ok: false, reason: 'claims a price change will cause a result' }
  return { ok: true, points: sentences }
}

/** Fixed wording over the same facts; used when the model is unavailable or its reply fails validation. */
export function templateInsight(facts: Fact[]): string[] {
  if (!facts.length) return ['There is not enough in this upload to measure anything yet.']
  return facts.map((f) => f.text)
}

type ChatFn = (messages: ChatMessage[], options?: ChatOptions) => Promise<ChatResult>

export async function generateDataInsight(results: DataResults, chatFn: ChatFn = defaultChat): Promise<DataInsight> {
  const facts = buildFacts(results)
  const grounding = { scope: 'data' as const, fact_ids: facts.map((f) => f.id), facts: facts.map((f) => f.text), validator: DATA_VALIDATOR_VERSION }
  let reason: string
  if (!facts.length) {
    return { points: templateInsight(facts), source: 'template', model: DATA_TEMPLATE_MODEL, grounding: { ...grounding, source: 'template', fallback_reason: 'no facts to summarise' } }
  }
  try {
    const { text, model } = await chatFn(buildMessages(facts), { maxTokens: 300, temperature: 0.2 })
    const v = validateData(text, facts)
    if (v.ok) return { points: v.points, source: 'model', model, grounding: { ...grounding, source: 'model' } }
    reason = `model reply rejected: ${v.reason}`
  } catch (err) {
    reason = err instanceof Error ? err.message : 'model call failed'
  }
  return { points: templateInsight(facts), source: 'template', model: DATA_TEMPLATE_MODEL, grounding: { ...grounding, source: 'template', fallback_reason: reason } }
}
