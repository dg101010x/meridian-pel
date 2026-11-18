// A made-up corner shop, so anyone can see what Meridian shows before uploading a file. Nothing here
// is stored or sent anywhere. The dates are fixed (not relative to today) so the sample is identical
// on every visit, and each product is built to show a different outcome.

import type { SalesRow } from './data/intake'

export const DEMO_DAYS = 180
const START = Date.UTC(2026, 2, 2) // Monday 2 March 2026
const DAY_MS = 86_400_000
const WEEKDAY = [1.0, 0.95, 0.95, 1.0, 1.1, 1.25, 1.15] // Monday first

type Product = {
  name: string
  base: number // units a day at the starting price
  elasticity: number // the true effect the sample is generated from
  /** [first day, price] pairs, in order. */
  schedule: [number, number][]
  /** Days at a promotional price, with a bump in units on top of the price effect. */
  promos?: { from: number; to: number; price: number }[]
}

const PRODUCTS: Product[] = [
  // Four clear changes, each held for weeks: enough to measure. Customers barely react.
  { name: 'Bread loaf', base: 38, elasticity: -0.5, schedule: [[0, 50], [40, 57], [80, 50], [120, 59], [150, 53]] },
  // Four clear changes. Customers react strongly.
  { name: 'Iced coffee', base: 22, elasticity: -1.6, schedule: [[0, 120], [35, 136], [75, 110], [115, 132], [150, 118]] },
  // Only two changes: close, but not enough yet.
  { name: 'Cooking oil 1L', base: 14, elasticity: -1.0, schedule: [[0, 300], [60, 320], [120, 300]] },
  // The price never moved.
  { name: 'Rice 2kg', base: 18, elasticity: -0.8, schedule: [[0, 240]] },
  // Face value, set by the operator.
  { name: 'Phone credit', base: 30, elasticity: 0, schedule: [[0, 100]] },
  // Sales jumped on three short promotions. Those are not regular price changes and do not count.
  {
    name: 'Eggs (tray)',
    base: 9,
    elasticity: -1.0,
    schedule: [[0, 420]],
    promos: [
      { from: 30, to: 34, price: 380 },
      { from: 90, to: 93, price: 360 },
      { from: 140, to: 144, price: 340 },
    ],
  },
]

/**
 * The true elasticity each sample product was generated from. Published so anyone can check the estimator
 * against a known answer. One seeded sample under friendly conditions, not proof it works on real shops.
 */
export const DEMO_TRUE_ELASTICITY: Readonly<Record<string, number>> = Object.fromEntries(
  PRODUCTS.map((p) => [p.name, p.elasticity]),
)

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const isoDay = (offset: number) => new Date(START + offset * DAY_MS).toISOString().slice(0, 10)

export function demoSalesRows(): SalesRow[] {
  const rows: SalesRow[] = []
  PRODUCTS.forEach((p, pi) => {
    const rand = mulberry32(1000 + pi)
    const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand())
    const p0 = p.schedule[0][1]
    for (let d = 0; d < DEMO_DAYS; d++) {
      let price = p0
      for (const [from, value] of p.schedule) if (d >= from) price = value
      let lift = 1
      const promo = p.promos?.find((x) => d >= x.from && d <= x.to)
      if (promo) {
        price = promo.price
        lift = 1.3
      }
      const weekday = WEEKDAY[(new Date(START + d * DAY_MS).getUTCDay() + 6) % 7]
      const expected = p.base * Math.pow(price / p0, p.elasticity) * weekday * lift
      const units = Math.max(0, Math.round(expected * Math.exp(0.12 * gauss())))
      rows.push({ product: p.name, observed_on: isoDay(d), price, units })
    }
  })
  return rows
}
