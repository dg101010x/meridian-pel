// Free-text questions in the "Why" chat. The four suggested questions are answered from fixed wording in
// plan.ts. Anything else may go to a language model, which sees only this product's numbers; its reply is
// thrown away unless every number in it is one of those numbers (the same check the summary uses).

import { chat as defaultChat, type ChatMessage, type ChatOptions, type ChatResult } from './ai/huggingface'
import { validateData, type Fact } from './insights/data'
import { answer, classify, planFacts, whatIcanAnswerFor, type Plan } from './plan'

export const MAX_QUESTION_CHARS = 300

export type WhyAnswer = { answer: string; source: 'template' | 'model'; fallback_reason?: string }

const SYSTEM_PROMPT = `You answer one question from a small shop owner about one of their products.
You are given numbered facts computed from their own sales data.

Rules:
- Answer in two to four plain sentences. No headings, no lists, no introduction.
- Use only the facts given. Every number you write must appear in the facts, written the same way.
- Do not add any other numbers, prices, percentages or dates.
- Never promise a result. Say "tends to" or "would likely", not "will".
- This is how the shop sold before, not a controlled test. Say so if the owner asks how sure it is.
- If the facts cannot answer the question, say that plainly and suggest asking about the price, how many they could sell, how sure we are, or what to do first.`

export function buildWhyMessages(facts: Fact[], question: string): ChatMessage[] {
  const list = facts.map((f, i) => `${i + 1}. ${f.text}`).join('\n')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `Facts about this product:\n${list}\n\nOwner's question: ${question.slice(0, MAX_QUESTION_CHARS)}` },
  ]
}

export const whatIcanAnswer = (plan: Plan) => whatIcanAnswerFor(plan.product)

type ChatFn = (messages: ChatMessage[], options?: ChatOptions) => Promise<ChatResult>

export async function answerFreeText(plan: Plan, text: string, chatFn: ChatFn = defaultChat): Promise<WhyAnswer> {
  const question = text.trim().slice(0, MAX_QUESTION_CHARS)
  const known = classify(question)
  if (known) return { answer: answer(known, plan), source: 'template' }

  let reason: string
  try {
    const facts = planFacts(plan)
    const { text: reply } = await chatFn(buildWhyMessages(facts, question), { maxTokens: 220, temperature: 0.2 })
    const v = validateData(reply, facts)
    if (v.ok) return { answer: v.points.join(' '), source: 'model' }
    reason = `model reply rejected: ${v.reason}`
  } catch (err) {
    reason = err instanceof Error ? err.message : 'model call failed'
  }
  return { answer: whatIcanAnswer(plan), source: 'template', fallback_reason: reason }
}
