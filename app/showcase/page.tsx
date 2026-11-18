import type { Metadata } from 'next'
import { Showcase } from './showcase'

// A public, self-contained demo: the sample data and every calculation live in the browser bundle.
// No API calls, no secrets, no database. Robots stay blocked site-wide (app/robots.ts, root layout).
export const metadata: Metadata = {
  title: 'How Meridian measures price sensitivity | Meridian',
  description:
    'An interactive walk-through of Meridian’s pricing model on a made-up corner shop: price elasticity measured from sales, likely ranges instead of single numbers, and honest “not enough data” answers.',
  openGraph: {
    title: 'How Meridian measures price sensitivity',
    description: 'Play with a sample shop: measured price elasticity, likely ranges, and what happens to sales if you change a price.',
    type: 'website',
  },
}

export default function ShowcasePage() {
  return <Showcase />
}
