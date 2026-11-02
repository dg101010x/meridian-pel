// Small hand-written examples of the owner view, for tests and local development. Fake shop data.

import type { Badge, Guard, Money, Recommendation, Runway, ViewPayload } from '../view'

const gbp = (label: string): Money => ({ kind: 'currency', low: 1, mid: 2, high: 3, label })
const units = (label: string): Money => ({ kind: 'units', low: -2, mid: -1, high: 0, label })

const measured: Badge = { evidence: 'measured', tone: 'green', text: 'Measured' }
const guardBadge: Badge = { evidence: 'guard', tone: 'blue', text: 'Guard' }

export const changeCard: Recommendation = {
  id: 'rec_olive_oil',
  product: 'Olive Oil',
  kind: 'change',
  badge: measured,
  headline: 'Try $15.23 on Olive Oil, up from $14.50.',
  profit_per_week: gbp('+$30.96 to +$38.07'),
  revenue_per_week: gbp('+$12.83 to +$30.23'),
  units_per_week: units('0.9 to 2 fewer a week'),
  bounds: { floor_price: 11.25, current_price: 14.5, proposed_price: 15.23, stays_above_floor: true, notice: null },
  why: 'When the price went up before, sales fell by less than the price rose.',
  how_sure: "5 counted price changes behind this. It's a trial, not a promise.",
  primary_action: 'plan_change',
  primary_label: 'Plan this change',
  guard: null,
  facts: [
    { id: 'now', text: 'Price now $14.50; about 60 sold a week.' },
    { id: 'floor', text: 'Price floor $11.25.' },
  ],
}

export const testCard: Recommendation = {
  ...changeCard,
  id: 'rec_coffee',
  product: 'Coffee',
  kind: 'test',
  headline: 'Try $9.45 on Coffee as a 3-week test.',
  profit_per_week: null,
  revenue_per_week: gbp('-$10.39 to +$10.69'),
  bounds: { floor_price: null, current_price: 9, proposed_price: 9.45, stays_above_floor: null, notice: "Add this product's unit cost to see your price floor and profit." },
  primary_action: 'start_test',
  primary_label: 'Start the test',
}

export const holdCard: Recommendation = {
  ...testCard,
  id: 'rec_bread',
  product: 'Bread',
  kind: 'hold',
  headline: 'Keep $3.20 on Bread.',
  primary_action: 'none',
  primary_label: null,
}

const biscuitsGuard: Guard = {
  code: 'too_few_price_changes',
  title: 'Steady-price guard',
  body: "Biscuits' price has changed 1 time in a way we can count. We need 3 before we suggest a price.",
  unlock_hint: '2 more price changes, each held for 3 weeks, will unlock the numbers.',
}

export const guardCard: Recommendation = {
  ...testCard,
  id: 'rec_biscuits',
  product: 'Biscuits',
  badge: guardBadge,
  headline: 'Holding $2.49 on Biscuits for now.',
  revenue_per_week: null,
  units_per_week: null,
  why: biscuitsGuard.body,
  primary_label: 'Try a small test',
  guard: biscuitsGuard,
  facts: [],
}

/** A suggested price that would go under the owner's floor. */
export const breachCard: Recommendation = {
  ...changeCard,
  id: 'rec_soap',
  product: 'Soap',
  bounds: { floor_price: 2.2, current_price: 2, proposed_price: 2.1, stays_above_floor: false, notice: 'This price is under your floor.' },
}

const allReached: Runway = {
  steps: [
    { key: 'starter', label: 'Starter: typical numbers for shops like yours', reached: true },
    { key: 'learning', label: 'Learning your weekly patterns', reached: true },
    { key: 'your_shop', label: "Your shop's own numbers", reached: true },
    { key: 'fine_tuned', label: 'Fine-tuned', reached: true },
  ],
  current: 'fine_tuned',
  percent: 100,
  next_unlock: 'Every price change you hold for 3 weeks keeps your numbers current.',
}

/** Own-shop numbers: change, test and guard cards, one hold, a measured price-points panel. */
export const measuredView: ViewPayload = {
  schema_version: '1',
  summary_line: '2 ideas waiting. 1 price held steady by a guard.',
  inbox: [changeCard, testCard, guardCard, breachCard],
  held: [holdCard],
  waiting: [],
  price_points: {
    badge: measured,
    title: 'How your shoppers react to price',
    body: 'Across your shop, a 10% price rise has gone with about 12% fewer sales.',
    facts: [{ id: 'reaction', text: '10% price rise: about 12% fewer sales.' }],
  },
  tiles: { profit_per_week: gbp('$420'), on_watch: 2, guards_active: 1 },
  runway: allReached,
  benchmark_note: null,
}

/** Only typical numbers for shops like yours: guard cards, a dashed benchmark note, no price-points panel. */
export const benchmarkView: ViewPayload = {
  ...measuredView,
  summary_line: 'No new ideas today. 1 price held steady by a guard.',
  inbox: [guardCard],
  held: [],
  price_points: null,
  benchmark_note: "Typical for shops like yours: a 10% price rise usually means about 16% fewer sales. This is not your shop's own result.",
  tiles: { profit_per_week: null, on_watch: 2, guards_active: 1 },
  runway: {
    steps: allReached.steps.map((s, i) => ({ ...s, reached: i === 0 })),
    current: 'starter',
    percent: 10,
    next_unlock: '26 more days of sales will show your weekly patterns.',
  },
}

/** The price check ran out of time: a quick-read panel would be amber, this one is queued and waiting. */
export const queuedView: ViewPayload = {
  ...measuredView,
  price_points: {
    badge: { evidence: 'queued', tone: 'grey', text: 'Queued' },
    title: 'Price check queued',
    body: "We'll look at this again on your next upload.",
    facts: [],
  },
  waiting: [{ code: 'time_budget', title: 'Price check queued', body: "We'll look at this again on your next upload.", unlock_hint: null }],
}
