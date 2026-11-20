import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEMO_TRUE_ELASTICITY, demoSalesRows } from './demo'
import { estimateElasticities } from './stats/elasticity'

const f2 = (n: number) => n.toFixed(2)

describe('known-truth check on the sample shop', () => {
  const result = estimateElasticities(demoSalesRows())

  it('recovers each measured product inside its 95% range', () => {
    const measured = result.products.filter((p) => p.elasticity !== null && p.ci_low !== null && p.ci_high !== null)
    expect(measured.length).toBeGreaterThan(0)
    for (const p of measured) {
      const truth = DEMO_TRUE_ELASTICITY[p.product]
      expect(truth, p.product).toBeDefined()
      expect(truth).toBeGreaterThanOrEqual(p.ci_low!)
      expect(truth).toBeLessThanOrEqual(p.ci_high!)
    }
  })

  it('matches the table in README.md, so the published numbers cannot drift from the code', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    for (const p of result.products) {
      const truth = DEMO_TRUE_ELASTICITY[p.product]
      const row = readme.split('\n').find((l) => l.startsWith(`| ${p.product} |`))
      expect(row, `README row for ${p.product}`).toBeDefined()
      const cells = row!.split('|').map((c) => c.trim())
      expect(cells[2]).toBe(f2(truth).replace('-', '−'))
      if (p.elasticity !== null && p.ci_low !== null && p.ci_high !== null) {
        expect(cells[3]).toBe(f2(p.elasticity).replace('-', '−'))
        expect(cells[4]).toBe(`${f2(p.ci_low).replace('-', '−')} to ${f2(p.ci_high).replace('-', '−')}`)
      } else {
        expect(cells[3]).toBe('no number')
      }
    }
  })
})
