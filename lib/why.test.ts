import { describe, expect, it, vi } from 'vitest'
import { MAX_QUESTION_CHARS, answerFreeText, buildWhyMessages, whatIcanAnswer } from './why'
import { planFacts, planFor } from './plan'
import type { ProductElasticity } from './stats/elasticity'
import type { HistoryRow } from './stats/price-history'

const eggs: ProductElasticity = {
  product: 'Eggs', n: 260, distinct_prices: 14, price_min: 8, price_max: 10, avg_units: 20, revenue: 40000, status: 'estimated',
  elasticity: -0.5, ci_low: -0.8, ci_high: -0.2, r2: 0.4, note: 'ok', changes_counted: 4, changes_total: 6,
}
const rows: HistoryRow[] = Array.from({ length: 60 }, (_, i) => ({
  observed_on: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), price: 10, units: 10,
}))
const plan = planFor(eggs, rows)

describe('answerFreeText', () => {
  it('answers a recognised question from fixed wording without calling the model', async () => {
    const chatFn = vi.fn()
    const r = await answerFreeText(plan, 'how many could I sell at that price?', chatFn)
    expect(r.source).toBe('template')
    expect(r.answer).toContain('a week')
    expect(chatFn).not.toHaveBeenCalled()
  })

  it('uses the model for anything else and keeps a reply built from the facts', async () => {
    const chatFn = vi.fn(async () => ({ text: 'Eggs sell steadily in your history. Your price now is 10.00.', model: 'm' }))
    const r = await answerFreeText(plan, 'is egg a staple', chatFn)
    expect(r.source).toBe('model')
    expect(r.answer).toContain('10.00')
    const [messages] = chatFn.mock.calls[0] as unknown as [{ content: string }[]]
    expect(messages[1].content).toContain('Owner\'s question: is egg a staple')
    for (const f of planFacts(plan)) expect(messages[1].content).toContain(f.text)
  })

  it('throws away a reply with a number the facts do not contain', async () => {
    const chatFn = vi.fn(async () => ({ text: 'Raise it to 12.40 and you will sell 500.', model: 'm' }))
    const r = await answerFreeText(plan, 'is egg a staple', chatFn)
    expect(r.source).toBe('template')
    expect(r.answer).toBe(whatIcanAnswer(plan))
    expect(r.fallback_reason).toContain('numbers not in the results')
  })

  it('falls back when the model is unavailable', async () => {
    const chatFn = vi.fn(async () => {
      throw new Error('HF_TOKEN is not set')
    })
    const r = await answerFreeText(plan, 'is egg a staple', chatFn)
    expect(r).toMatchObject({ source: 'template', fallback_reason: 'HF_TOKEN is not set' })
  })

  it('cuts a very long question before it reaches the model', () => {
    const m = buildWhyMessages(planFacts(plan), 'x'.repeat(5000))
    expect(m[1].content).toContain('x'.repeat(MAX_QUESTION_CHARS))
    expect(m[1].content).not.toContain('x'.repeat(MAX_QUESTION_CHARS + 1))
  })
})
