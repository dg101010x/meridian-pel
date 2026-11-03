import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { measuredView } from '@/lib/__fixtures__/view'
import { rowsFromView } from './group'
import { ProductList } from './product-list'

const html = renderToStaticMarkup(createElement(ProductList, { businessId: 'biz-1', rows: rowsFromView(measuredView) }))

describe('ProductList', () => {
  it('prints the three groups in order with their counts', () => {
    const ideas = html.indexOf('Ideas')
    const steady = html.indexOf('Held steady')
    const leave = html.indexOf('Leave alone')
    expect(ideas).toBeGreaterThan(-1)
    expect(steady).toBeGreaterThan(ideas)
    expect(leave).toBeGreaterThan(steady)
    expect(html).toContain('5 products')
  })

  it('links each product to its page with the name encoded', () => {
    expect(html).toContain('href="/b/biz-1/products/Olive%20Oil"')
    expect(html).toContain('href="/b/biz-1/products/Bread"')
  })

  it('shows the badge, the card headline and the evidence line', () => {
    expect(html).toContain('Measured')
    expect(html).toContain('Try $15.23 on Olive Oil, up from $14.50.')
    expect(html).toContain('5 counted price changes')
    expect(html).toContain('Guard')
  })

  it('has a labelled search box', () => {
    expect(html).toContain('type="search"')
    expect(html).toContain('Search products by name')
  })
})
