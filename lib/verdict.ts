// Turns a product's measured elasticity into one of three plain verdicts. Honest by construction:
// the in-app estimate is a correlation inside the shop's own history, not a controlled test, so it
// can suggest a small trial but never says "raise the price". Weak evidence always lands on "test".

import { MIN_OBSERVATIONS, describe, type ProductElasticity } from './stats/elasticity'
import { CHANGES_NEEDED } from './stats/price-history'

export type VerdictKind = 'try_rise' | 'hold' | 'test'
export type Verdict = {
  kind: VerdictKind
  /** The verdict itself, as a short imperative. */
  headline: string
  /** Why, in a sentence or two. */
  reason: string
  /** What to do next, when there is a concrete step. */
  step?: string
}

/** At an elasticity of -1, a price change leaves the money taken in unchanged. */
export const BREAK_EVEN = -1
export const TRIAL_STEP_PCT = 5

export const VERDICT_LABEL: Record<VerdictKind, string> = {
  try_rise: 'Try a small rise',
  hold: 'Hold the price',
  test: 'Run a price test',
}

/** Say what the price history shows, so the reason never contradicts the history strip beneath it. */
function insufficientReason(p: ProductElasticity): string {
  if (p.n < MIN_OBSERVATIONS || p.changes_counted === undefined || p.changes_total === undefined) return p.note
  if (p.changes_counted >= CHANGES_NEEDED) return p.note
  if (p.changes_total === 0) return 'The price never changed, so there is nothing to compare.'
  const moved = p.changes_total === 1 ? 'once' : `${p.changes_total} times`
  return `The price moved ${moved}, but only ${p.changes_counted} lasted long enough to count. It takes ${CHANGES_NEEDED}.`
}

export function verdictFor(p: ProductElasticity): Verdict {
  if (p.status === 'insufficient' || p.elasticity === null || p.ci_low === null || p.ci_high === null) {
    return {
      kind: 'test',
      headline: VERDICT_LABEL.test,
      reason: insufficientReason(p),
      step: 'Change the price by a few percent, keep it for three weeks, then upload again.',
    }
  }

  if (p.status === 'uncertain') {
    return {
      kind: 'test',
      headline: VERDICT_LABEL.test,
      reason: p.note,
      step: 'A deliberate price change held for three weeks would settle it.',
    }
  }

  // Sales moved with price, but if too few of those price moves were real, regular changes (rather than
  // short promotions or one-off dips), the match may be a coincidence. Weak evidence means test.
  if (p.changes_counted !== undefined && p.changes_counted < CHANGES_NEEDED) {
    return {
      kind: 'test',
      headline: VERDICT_LABEL.test,
      reason: `Sales moved with price, but only ${p.changes_counted} of ${p.changes_total ?? p.changes_counted} price changes lasted long enough to count. A promotion or a season could explain the rest.`,
      step: 'A deliberate price change held for three weeks would settle it.',
    }
  }

  if (p.ci_high < BREAK_EVEN) {
    return {
      kind: 'hold',
      headline: VERDICT_LABEL.hold,
      reason: `${describe(p.elasticity)} A rise would probably lose more in sales than it gains in price.`,
    }
  }

  if (p.ci_low > BREAK_EVEN) {
    return {
      kind: 'try_rise',
      headline: VERDICT_LABEL.try_rise,
      reason: `${describe(p.elasticity)} A small rise would probably bring in more money.`,
      step: `Try ${TRIAL_STEP_PCT}% on this product for two weeks and compare with the weeks before. Check your margin first.`,
    }
  }

  return {
    kind: 'test',
    headline: VERDICT_LABEL.test,
    reason: 'Your history cannot tell whether a rise would add or lose money.',
    step: 'A deliberate price change held for three weeks would settle it.',
  }
}
