import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { demoSalesRows } from '@/lib/demo'
import { estimateElasticities } from '@/lib/stats/elasticity'
import { SHOWCASE } from './content'
import { buildSample, fmtInt, publishedAt, tryPrice, windowCurve } from './model'
import { Showcase, TryPrice } from './showcase'

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const sample = buildSample()
const noop = () => {}
const sliderOf = (out: string) => out.match(/<input[^>]*type="range"[^>]*>/)?.[0] ?? ''

describe('sample counts', () => {
  it('are computed from the demo rows, not typed in', () => {
    const rows = demoSalesRows()
    const g = sample.glance
    expect(g.rows).toBe(rows.length)
    expect(g.products).toBe(new Set(rows.map((r) => r.product)).size)
    expect(g.days).toBe(new Set(rows.map((r) => r.observed_on)).size)
    expect(g.units).toBe(rows.reduce((s, r) => s + r.units, 0))
    const result = estimateElasticities(rows)
    expect(g.measured).toBe(result.products.filter((p) => p.status !== 'insufficient').length)
    expect(g.changesCounted).toBe(result.products.reduce((s, p) => s + (p.changes_counted ?? 0), 0))
    expect(g.measured + g.unmeasurable).toBe(g.products)
  })
})

describe('showcase page', () => {
  const out = html(createElement(Showcase))

  it('renders the live counts in the glance strip', () => {
    const g = sample.glance
    expect(out).toContain(fmtInt(g.rows))
    expect(out).toContain(`>${fmtInt(g.days)}<`)
    expect(out).toContain(fmtInt(g.units))
    expect(out).toContain(`${g.measured} of ${g.products}`)
    expect(out).toContain(SHOWCASE.dataHelp.dataLine(g.rows, g.products, g.days))
  })

  it('shows every section, the disclaimer and a way back and in', () => {
    for (const k of ['sample', 'tryPrice', 'howSure', 'noAnswer', 'fullEngine'] as const) {
      expect(out).toContain(SHOWCASE.sections[k].title.replace(/'/g, '&#x27;'))
    }
    expect(out).toContain(SHOWCASE.disclaimer)
    expect(out).toContain('href="/"')
    expect(out).toContain('href="/login"')
  })

  it('starts on a measured product with a working slider', () => {
    const first = sample.products.find((p) => p.status === 'measured')!
    expect(out).toContain(first.name)
    expect(out).not.toContain('data-testid="try-disabled"')
  })
})

describe('try a price', () => {
  it('disables the slider and explains why for a product the model cannot measure', () => {
    const p = sample.products.find((x) => x.status === 'insufficient')!
    expect(p).toBeDefined()
    const out = html(createElement(TryPrice, { s: sample, product: p, setProduct: noop }))
    expect(sliderOf(out)).toContain('disabled=""')
    expect(out).toContain('data-testid="try-disabled"')
    expect(out).toContain(`${p.name} has no measured answer yet.`)
    expect(tryPrice(p, 10)).toBeNull()
  })

  it('enables the slider for a measured product and shows ranges', () => {
    const p = sample.products.find((x) => x.status === 'measured')!
    const out = html(createElement(TryPrice, { s: sample, product: p, setProduct: noop }))
    expect(sliderOf(out)).not.toContain('disabled=""')
    const t = tryPrice(p, 10)!
    expect(t.units.low).toBeLessThanOrEqual(t.units.mid)
    expect(t.units.mid).toBeLessThanOrEqual(t.units.high)
    expect(t.revenueChange.low).toBeLessThanOrEqual(t.revenueChange.high)
  })
})

describe('how sure', () => {
  it('re-runs the estimator: no answer early on, a narrower published range with all the data', () => {
    const p = sample.products.find((x) => x.status === 'measured')!
    expect(publishedAt(sample.rows, sample.dates, 30, p.name)?.status).toBe('insufficient')
    const all = publishedAt(sample.rows, sample.dates, sample.dates.length, p.name)!
    expect(all.elasticity).toBeCloseTo(p.estimate.elasticity!, 10)
    const curve = windowCurve(sample.rows, sample.dates, p.name).filter((w) => w.raw)
    const width = (w: (typeof curve)[number]) => w.raw!.high - w.raw!.low
    expect(width(curve[curve.length - 1])).toBeLessThan(width(curve[0]))
  })
})
