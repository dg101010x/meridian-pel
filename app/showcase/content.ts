// Plain-English copy for the /showcase page. Every number a visitor sees about the sample data is
// computed by the page at runtime and passed into the functions below; the only numbers written here
// are the estimator's own thresholds, imported from the code that enforces them.
//
// Scope labels matter: the page runs the public in-browser estimator on made-up data. The full LAEE
// engine runs on the live product only, and is described here at the level of ARCHITECTURE.md.

import { MIN_DISTINCT_PRICES, MIN_OBSERVATIONS, MIN_PRICE_SPREAD } from '@/lib/stats/elasticity'
import { HORIZON_DAYS, MIN_WEEKS } from '@/lib/stats/forecast'
import { CHANGES_NEEDED, MIN_CHANGE, MIN_HOLD_DAYS } from '@/lib/stats/price-history'
import { TRIAL_STEP_PCT } from '@/lib/verdict'

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

/** Where a method actually runs. `background` means a general idea in the field, not claimed for Meridian. */
export type Scope = 'here' | 'engine' | 'background'

export type HeroTerm = { term: string; plain: string }
export type HeroCopy = {
  eyebrow: string
  title: string
  subtitle: string
  /** The three field names, each with an everyday translation. */
  terms: HeroTerm[]
}

export type GlossaryEntry = {
  term: string
  plain: string
  example: string
  scope: Scope
}

export type PipelineStep = {
  title: string
  plain: string
  technical: string
  scope: Scope
}

export type SectionPoint = { title: string; plain: string }
export type SectionCopy = {
  title: string
  intro: string
  /** Optional short follow-up line under the intro. */
  note?: string
  /** Optional list of short points, used by "What the full engine adds". */
  points?: SectionPoint[]
}

export type SectionKey = 'sample' | 'tryPrice' | 'howSure' | 'noAnswer' | 'fullEngine'

export type DataHelp = {
  /** e.g. "1,080 rows of sales: 6 products, one row per product per day, over 180 days." */
  dataLine: (rows: number, products: number, days: number) => string
  /** e.g. "Bread loaf: the price changed 4 times, and 4 counted as evidence." */
  priceChangesLine: (product: string, changes: number, counted: number) => string
  /** e.g. "2 of 6 products have enough evidence for a measured answer." */
  measuredLine: (measured: number, products: number) => string
  /** e.g. "Shown at 50 to 59, its own price range in the sample." */
  priceRangeLine: (min: number, max: number) => string
}

export type TryPriceHelp = {
  /** The main sentence under the price slider. Percentages are signed, e.g. -3.2 means 3.2% fewer. */
  summary: (product: string, pctChange: number, unitsPct: number, revenuePct: number) => string
  /** The slider's likely range for units, from the low and high ends of the interval. */
  unitsRange: (lowPct: number, highPct: number) => string
  /** Shown when the chosen price is outside anything the shop has actually charged. */
  outsideHistory: (price: number, min: number, max: number) => string
  /** Shown instead of a prediction when a product has no measured answer. */
  noEstimate: (product: string, reason: string) => string
  /** One plain reading of an elasticity, e.g. "A 10% price rise goes with about 6.4% fewer units sold." */
  elasticityLine: (elasticity: number) => string
  breakEven: string
  revenueNotProfit: string
  caution: string
}

export type HowSureHelp = {
  /** e.g. "Bread loaf: most likely -0.64, and likely between -0.96 and -0.32." */
  intervalLine: (product: string, estimate: number, low: number, high: number) => string
  /** A plain reading of where the interval sits relative to zero and to -1. */
  intervalMeaning: (low: number, high: number) => string
  /** The forecast card, e.g. "About 1,180 units over the next 30 days, likely 1,050 to 1,310." */
  forecastLine: (product: string, units: number, low: number, high: number, days: number) => string
}

export type DemoProductName =
  | 'Bread loaf'
  | 'Iced coffee'
  | 'Cooking oil 1L'
  | 'Rice 2kg'
  | 'Phone credit'
  | 'Eggs (tray)'

export type Showcase = {
  hero: HeroCopy
  glossary: GlossaryEntry[]
  pipeline: PipelineStep[]
  sections: Record<SectionKey, SectionCopy>
  dataHelp: DataHelp
  tryPriceHelp: TryPriceHelp
  howSureHelp: HowSureHelp
  products: Record<DemoProductName, string>
  scopeLabel: Record<Scope, string>
  disclaimer: string
}

// ---------------------------------------------------------------------------------------------
// Small formatters
// ---------------------------------------------------------------------------------------------

/** Absolute percent, whole numbers from 10 up, one decimal below (as lib/stats/elasticity.ts does). */
function pct(n: number): string {
  const a = Math.abs(n)
  const r = a >= 10 ? Math.round(a) : Math.round(a * 10) / 10
  return `${r}%`
}

const nearZero = (n: number) => Math.abs(n) < 0.05
const count = (n: number) => n.toLocaleString('en-US')
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`
const signed = (n: number) => (n < 0 ? `−${Math.abs(n).toFixed(2)}` : n.toFixed(2))
const money = (n: number) => (n >= 100 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 100) / 100))

const changePct = Math.round(MIN_CHANGE * 100)
const holdWeeks = MIN_HOLD_DAYS / 7
const spreadPct = Math.round(MIN_PRICE_SPREAD * 100)

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

export const SHOWCASE: Showcase = {
  hero: {
    eyebrow: 'Economics and statistics, applied to a corner shop',
    title: 'Flight prices change every day. Why are corner-shop prices stuck?',
    subtitle:
      'This page measures it from a sample shop, live in your browser. It shows the size of the effect, how sure it is, and when the data is too thin to say anything at all.',
    terms: [
      {
        term: 'Price elasticity of demand',
        plain: 'How strongly shoppers react to a price change, as one number.',
      },
      {
        term: 'Causal inference',
        plain: 'Telling a real cause apart from a coincidence. This page shows the idea with a simple fit; the full engine on the live product does the careful version.',
      },
      {
        term: 'Uncertainty quantification',
        plain: 'Saying how sure we are. Every answer comes with a likely range, not just one number.',
      },
    ],
  },

  glossary: [
    {
      term: 'Price elasticity',
      plain: 'How much sales change, in percent, when the price changes by 1%. A bigger number means shoppers are more sensitive.',
      example:
        'In the sample, iced coffee is sensitive: when its price went up, sales fell by a bigger percentage. Bread is not: a rise lost only a few buyers.',
      scope: 'here',
    },
    {
      term: 'Log-log regression',
      plain: 'Draw the best straight line through price and sales, both measured in percent changes. The slope of that line is the elasticity.',
      example: 'Each dot is one day of bread: its price and how many loaves sold. The page fits one line per product.',
      scope: 'here',
    },
    {
      term: 'Likely range (interval)',
      plain: 'The span the true answer most likely falls in. A narrow range means the data agrees with itself. A wide one means it does not.',
      example: 'Bread gets a single best guess plus a range around it. If that range stays on one side of a key value, the advice can be firm.',
      scope: 'here',
    },
    {
      term: 'Sample size (observations)',
      plain: `How many data points we have. Here, one observation is one product on one day. The page wants at least ${MIN_OBSERVATIONS} days with sales.`,
      example: 'Every product in the sample shop has one row per day. More days make the line steadier.',
      scope: 'here',
    },
    {
      term: 'Price variation',
      plain: `The price has to move for us to learn anything. The page wants at least ${MIN_DISTINCT_PRICES} different prices and a spread of about ${spreadPct}%.`,
      example: 'Rice never changed price. However many days of rice sales there are, there is nothing to compare.',
      scope: 'here',
    },
    {
      term: 'Promotion vs regular price change',
      plain: `A promotion is a short dip that ends. A regular change is a new price that stays. A change counts here only if it is at least ${changePct}% and both prices hold for ${holdWeeks} weeks.`,
      example: 'Eggs had a few short promotions. Bread had prices that stayed put for weeks. Only the bread changes count.',
      scope: 'here',
    },
    {
      term: 'Confounding',
      plain:
        'When something else moves at the same time as the price, it can take the credit or the blame. "Sales went up when the price went down" may not mean the price did it.',
      example:
        'Eggs sold more during promotions, partly because a deal draws attention on its own. Reading all of that as a price effect would overstate it.',
      scope: 'here',
    },
    {
      term: 'Prior and shrinkage',
      plain:
        'Start from what published research and similar businesses show, then lean on the shop’s own data more as it grows. This keeps a thin history from giving a wild answer.',
      example:
        'Cooking oil does not have enough lasting changes yet. On the live product, the full engine can offer a benchmark for it, clearly labeled as a benchmark, not a measurement.',
      scope: 'engine',
    },
    {
      term: 'Event study',
      plain: 'Pick a moment when the price changed and stayed changed. Compare sales in the weeks before with the weeks after.',
      example: 'Each lasting bread price change is one event. Lining up several events makes the comparison more trustworthy.',
      scope: 'engine',
    },
    {
      term: 'Placebo test',
      plain:
        'Run the same comparison on a date when nothing changed. If the fake date also shows a big effect, the real result is suspect.',
      example:
        'Pretend bread’s price changed on a quiet Tuesday and check for a jump. This is a standard check in the field. This page does not run one.',
      scope: 'background',
    },
    {
      term: 'Guardrail and price floor',
      plain:
        'Rules that stop a suggestion from going too far. A price floor is the lowest price that still covers what the item costs the shop.',
      example: `On this page, weak evidence always ends in "run a test", and the boldest advice is a ${TRIAL_STEP_PCT}% trial. A bread floor would need its unit cost, which the sample does not include.`,
      scope: 'here',
    },
    {
      term: 'Forecast',
      plain: `A careful guess about future sales, based on recent weeks and their direction. It comes with a likely range, and needs at least ${MIN_WEEKS} full weeks.`,
      example: `The page estimates how many loaves of bread will sell over the next ${HORIZON_DAYS} days.`,
      scope: 'here',
    },
  ],

  pipeline: [
    {
      title: 'Line up the sales',
      plain: 'Each row is one product on one day: its price and how many sold. Days with zero sales are set aside, because the math works in percentages.',
      technical: 'Product-day panel; zero-unit rows excluded before taking logs.',
      scope: 'here',
    },
    {
      title: 'Find the real price changes',
      plain: `Short promotions are not new prices. A change counts only if it is at least ${changePct}% and both prices last ${holdWeeks} weeks.`,
      technical: `Run-length price history; a change counts if it moves at least ${changePct}% and both runs last ${MIN_HOLD_DAYS} days.`,
      scope: 'here',
    },
    {
      title: 'Measure the reaction',
      plain: 'For each product, fit the best straight line between price and sales. Its slope is the elasticity.',
      technical: 'Per-product OLS of ln(units) on ln(price).',
      scope: 'here',
    },
    {
      title: 'Check how sure we are',
      plain: 'Work out a likely range around each answer. Noisy data gives a wide range, and the page says so.',
      technical: '95% interval from heteroskedasticity-robust (HC1) standard errors.',
      scope: 'here',
    },
    {
      title: 'Refuse when the evidence is thin',
      plain: 'Too few days, too few prices, or too few lasting changes means no number. A blank is better than a wrong answer.',
      technical: `Gates: ${MIN_OBSERVATIONS}+ selling days, ${MIN_DISTINCT_PRICES}+ distinct prices, about ${spreadPct}% log-price spread, ${CHANGES_NEEDED}+ counted changes.`,
      scope: 'here',
    },
    {
      title: 'Apply guardrails',
      plain: `The page never says "raise the price". At most it suggests a ${TRIAL_STEP_PCT}% trial, and only when the whole likely range agrees.`,
      technical: 'Decision rule: the interval must sit fully on one side of elasticity −1, the revenue break-even.',
      scope: 'here',
    },
    {
      title: 'Give a recommendation',
      plain: 'Each product gets one of three answers: try a small rise, hold the price, or run a price test.',
      technical: `Three-way verdict, plus a ${HORIZON_DAYS}-day demand forecast from recent level and damped trend.`,
      scope: 'here',
    },
  ],

  sections: {
    sample: {
      title: 'Your sample data',
      intro:
        'A made-up corner shop with half a year of daily sales. Each product was built to show a different outcome, so you can see when the model answers and when it holds back.',
    },
    tryPrice: {
      title: 'Try a price',
      intro:
        'Move the slider to pick a new price. The page uses the measured elasticity to estimate units sold and money taken in.',
      note: 'It only works for products with a measured answer.',
    },
    howSure: {
      title: 'How sure is the model?',
      intro:
        'Every answer is a best guess with a likely range. The dot is the best guess. The bar is where the true value most likely sits.',
      note: 'These are reads of past sales, not a controlled experiment.',
    },
    noAnswer: {
      title: 'Why some products get no answer',
      intro:
        'Saying "not enough data" is a feature. A model that always gives a number will sometimes give a confident wrong one.',
      note: `Each blank says what is missing, and what would fix it: usually a few price changes of ${changePct}% or more, each held for ${holdWeeks} weeks.`,
    },
    fullEngine: {
      title: 'What the full engine adds',
      intro:
        'This page runs a simple, open estimator in your browser. The live product also runs LAEE, a separate engine on the server that goes much further.',
      note: 'Everything below runs on the live product, not on this page.',
      points: [
        {
          title: 'Cleaner input',
          plain: 'It checks for suspect days, such as outliers and possible stockouts, and leaves them out.',
        },
        {
          title: 'A shop-wide measurement',
          plain: 'It measures all products together with a two-way fixed-effects Poisson model, and cross-checks it with other methods, including double machine learning.',
        },
        {
          title: 'Before-and-after studies',
          plain: 'Each lasting price change gets its own event study.',
        },
        {
          title: 'An evidence grade',
          plain: 'A fixed rule rates the evidence from 1, the strongest, to 7, no useful evidence, and says what would raise it.',
        },
        {
          title: 'Research benchmarks',
          plain: 'It can blend in published research, and it shows how much of the answer came from the shop’s own data.',
        },
        {
          title: 'Guardrails with a price floor',
          plain: 'Given unit costs, it keeps suggestions above a price floor. It can also say it cannot recommend anything.',
        },
        {
          title: 'No fake confidence',
          plain: 'It does not show a confidence score until that score has been calibrated.',
        },
        {
          title: 'Real data',
          plain: 'The live product reads each shop’s own sales, up to 25,000 product-days per upload.',
        },
      ],
    },
  },

  dataHelp: {
    dataLine: (rows, products, days) =>
      `${plural(rows, 'row', 'rows')} of sales: ${plural(products, 'product', 'products')}, one row per product per day, over ${plural(days, 'day', 'days')}.`,
    priceChangesLine: (product, changes, counted) => {
      if (changes === 0) return `${product}: the price never changed.`
      return `${product}: the price changed ${plural(changes, 'time', 'times')}, and ${counted === 0 ? 'none' : count(counted)} counted as evidence.`
    },
    measuredLine: (measured, products) =>
      measured === 0
        ? 'No product has enough evidence for a measured answer yet.'
        : `${count(measured)} of ${plural(products, 'product has', 'products have')} enough evidence for a measured answer.`,
    priceRangeLine: (min, max) =>
      min === max ? `The price was always ${money(min)}.` : `Prices in the sample ran from ${money(min)} to ${money(max)}.`,
  },

  tryPriceHelp: {
    summary: (product, pctChange, unitsPct, revenuePct) => {
      if (nearZero(pctChange)) return `${product} at today’s price. Move the slider to see a change.`
      const move = pctChange > 0 ? `went up ${pct(pctChange)}` : `went down ${pct(pctChange)}`
      const units = nearZero(unitsPct)
        ? 'about the same number of units sold'
        : `about ${pct(unitsPct)} ${unitsPct < 0 ? 'fewer' : 'more'} units sold`
      const revenue = nearZero(revenuePct)
        ? 'about the same money taken in'
        : `about ${pct(revenuePct)} ${revenuePct < 0 ? 'less' : 'more'} money taken in`
      return `If the price of ${product} ${move}, the model expects ${units} and ${revenue}.`
    },
    unitsRange: (lowPct, highPct) => {
      const [a, b] = lowPct <= highPct ? [lowPct, highPct] : [highPct, lowPct]
      const word = (n: number) => (nearZero(n) ? 'no change' : `${pct(n)} ${n < 0 ? 'fewer' : 'more'}`)
      return `Likely range for units: from ${word(a)} to ${word(b)}.`
    },
    outsideHistory: (price, min, max) =>
      `${money(price)} is outside the prices this shop has charged (${money(min)} to ${money(max)}), so treat this guess with extra care.`,
    noEstimate: (product, reason) => `${product} has no measured answer yet. ${reason}`,
    elasticityLine: (elasticity) => {
      const rounded = pct(elasticity * 10)
      if (nearZero(elasticity)) return 'Sales did not seem to react to price at all.'
      return elasticity < 0
        ? `A 10% price rise goes with about ${rounded} fewer units sold.`
        : `A 10% price rise goes with about ${rounded} more units sold, which is unlikely to be a real effect.`
    },
    breakEven:
      'At an elasticity of −1, a price change leaves the money taken in about the same. Closer to zero, a rise brings in more. Further from zero, it brings in less.',
    revenueNotProfit: 'Money taken in is not profit. Profit also needs what each item costs the shop, and the sample does not include that.',
    caution: 'This is a read of past sales, not a promise about the future.',
  },

  howSureHelp: {
    intervalLine: (product, estimate, low, high) =>
      `${product}: best guess ${signed(estimate)}, likely between ${signed(low)} and ${signed(high)}.`,
    intervalMeaning: (low, high) => {
      if (low <= 0 && high >= 0) return 'The range includes zero, so these sales may not react to price at all.'
      if (high > 0) return 'Sales rose with price here. Something else was probably moving too, so treat this as unreliable.'
      if (low > -1) return 'The whole range is between zero and −1. A small rise would probably bring in more money.'
      if (high < -1) return 'The whole range is beyond −1. A rise would probably lose more in sales than it gains in price.'
      return 'The range crosses −1, so the data cannot tell whether a rise would add or lose money.'
    },
    forecastLine: (product, units, low, high, days) =>
      `${product}: about ${count(units)} units over the next ${plural(days, 'day', 'days')}, likely between ${count(low)} and ${count(high)}.`,
  },

  products: {
    'Bread loaf': 'Several lasting price changes, and shoppers barely reacted. A small price rise could bring in more money.',
    'Iced coffee': 'Several lasting price changes, and shoppers reacted strongly. A rise would likely lose more in sales than it gains.',
    'Cooking oil 1L': 'The price changed and held, but not often enough yet. Close, but not enough to measure.',
    'Rice 2kg': 'The price never moved, so there is nothing to compare. A deliberate price test would fix that.',
    'Phone credit': 'Face value, fixed by the operator. There is no price to test, so the right answer is no answer.',
    'Eggs (tray)': 'Sales jumped during short promotions. Those are not regular price changes, so they do not count as evidence.',
  },

  scopeLabel: {
    here: 'Runs on this page',
    engine: 'Full engine, live product only',
    background: 'Background idea',
  },

  disclaimer: 'The shop, products and sales on this page are made up for demonstration. No real business data is shown.',
}
