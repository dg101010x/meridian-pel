import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { benchmarkView, breachCard, changeCard, guardCard, holdCard, measuredView, queuedView, testCard } from '@/lib/__fixtures__/view'
import { Inbox } from './inbox'
import { PricePoints } from './price-points'
import { RecommendationCard } from './recommendation-card'
import { Runway } from './runway'
import { Tiles } from './tiles'

// Server-side render only: checks what is printed, not clicks.
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const esc = (t: string) => t.replace(/'/g, '&#x27;')
const card = (rec: typeof changeCard) => html(createElement('ul', null, createElement(RecommendationCard, { rec })))

describe('RecommendationCard', () => {
  it('prints the engine text as given, with a badge word and the primary button', () => {
    const out = card(changeCard)
    expect(out).toContain('Try $15.23 on Olive Oil, up from $14.50.')
    expect(out).toContain('+$30.96 to +$38.07')
    expect(out).toContain('0.9 to 2 fewer a week')
    expect(out).toContain('Measured')
    expect(out).toContain('Plan this change')
    expect(out).toContain('Price floor $11.25.')
  })

  it('shows revenue when there is no profit, and the notice instead of a line when no floor is known', () => {
    const out = card(testCard)
    expect(out).toContain('Revenue per week')
    expect(out).toContain('-$10.39 to +$10.69')
    expect(out).toContain(esc(testCard.bounds.notice!))
    expect(out).not.toContain('Floor ')
  })

  it('has no button for a hold', () => {
    expect(card(holdCard)).not.toContain('aria-pressed')
  })

  it('shows the guard in the blue role with its hint and the test button', () => {
    const out = card(guardCard)
    expect(out).toContain('Steady-price guard')
    expect(out).toContain(guardCard.guard!.unlock_hint!)
    expect(out).toContain('Try a small test')
    expect(out).toContain('bg-blue-50')
    expect(out.split(esc(guardCard.guard!.body)).length - 1).toBe(1) // the same sentence is not printed twice
  })

  it('shows the notice in red only for a real breach', () => {
    expect(card(breachCard)).toContain('text-red-800')
    expect(card(changeCard)).not.toContain('text-red-800')
  })
})

describe('Inbox', () => {
  it('shows three cards, folds the rest, and tucks holds away', () => {
    const out = html(createElement(Inbox, { view: measuredView }))
    expect(out).toContain(measuredView.summary_line)
    expect(out).toContain('1 more idea<')
    expect(out).toContain('Prices we&#x27;d leave alone')
    expect(out).toContain('Keep $3.20 on Bread.')
  })

  it('has no extra disclosures when there is nothing to fold', () => {
    const out = html(createElement(Inbox, { view: { ...measuredView, inbox: [changeCard], held: [] } }))
    expect(out).not.toContain('more idea')
    expect(out).not.toContain('leave alone')
  })
})

describe('the other sections', () => {
  it('shows the price-points panel, benchmark note and waiting lines', () => {
    expect(html(createElement(PricePoints, { view: measuredView }))).toContain('How your shoppers react to price')
    const bench = html(createElement(PricePoints, { view: benchmarkView }))
    expect(bench).toContain('border-dashed')
    expect(bench).toContain('Typical for shops like yours')
    expect(html(createElement(PricePoints, { view: queuedView }))).toContain('Queued')
  })

  it('renders nothing for price points when there is nothing to say', () => {
    expect(html(createElement(PricePoints, { view: { ...benchmarkView, benchmark_note: null } }))).toBe('')
  })

  it('shows profit, or asks for unit costs', () => {
    expect(html(createElement(Tiles, { tiles: measuredView.tiles }))).toContain('$420')
    expect(html(createElement(Tiles, { tiles: benchmarkView.tiles }))).toContain('Add unit costs to see profit')
  })

  it('shows the runway bar and steps', () => {
    const out = html(createElement(Runway, { runway: benchmarkView.runway }))
    expect(out).toContain('aria-valuenow="10"')
    expect(out).toContain('26 more days of sales will show your weekly patterns.')
    expect(out).toContain('(not yet)')
  })
})
