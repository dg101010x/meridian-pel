import { describe, expect, it } from 'vitest'
import { guessMapping, normalizeInventory, normalizeSales, parseCsv, parseDate, parseNumber } from './intake'

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF, BOM and blank lines', () => {
    const t = parseCsv('﻿product,note\r\n"Tea, green","say ""hi"""\r\n\r\nCoffee,plain\r\n')
    expect(t.headers).toEqual(['product', 'note'])
    expect(t.rows).toEqual([['Tea, green', 'say "hi"'], ['Coffee', 'plain']])
  })
  it('detects semicolons', () => {
    expect(parseCsv('a;b\n1;2').rows).toEqual([['1', '2']])
  })
})

describe('parseNumber', () => {
  it.each([
    ['12', 12], ['12.5', 12.5], ['$1,234.50', 1234.5], ['1.234,50', 1234.5], ['3,5', 3.5], ['1,234', 1234], [' 7 ', 7],
  ])('%s -> %s', (raw, want) => expect(parseNumber(raw)).toBe(want))
  it.each(['', 'abc', '1.2.3', 'NaN'])('rejects %j', (raw) => expect(parseNumber(raw)).toBeNull())
})

describe('parseDate', () => {
  it('accepts ISO with or without time', () => {
    expect(parseDate('2026-03-09')).toBe('2026-03-09')
    expect(parseDate('2026-03-09 14:30:00')).toBe('2026-03-09')
  })
  it('reads d/m/y and m/d/y only when unambiguous', () => {
    expect(parseDate('25/12/2025')).toBe('2025-12-25')
    expect(parseDate('12/25/2025')).toBe('2025-12-25')
    expect(parseDate('03/04/2025')).toBeNull()
  })
  it('rejects impossible dates', () => {
    expect(parseDate('2026-02-30')).toBeNull()
    expect(parseDate('nope')).toBeNull()
  })
})

describe('guessMapping', () => {
  it('maps common headers and uses each column once', () => {
    const m = guessMapping('sales', ['Invoice Date', 'Item', 'Qty', 'Unit Price'])
    expect(m).toEqual({ product: 1, date: 0, price: 3, units: 2 })
  })
  it('leaves unmatched fields null', () => {
    expect(guessMapping('inventory', ['sku', 'date', 'on hand']).reorder_point).toBeNull()
  })
})

describe('normalizeSales', () => {
  const mapping = { product: 0, date: 1, price: 2, units: 3 }
  it('merges same product-day at the unit-weighted price and reports rejects', () => {
    const table = parseCsv('p,d,pr,u\nTea,2026-01-01,2,10\nTea,2026-01-01,4,30\nTea,2026-01-02,0,5\nTea,bad,2,5\n,2026-01-03,2,5\nTea,2026-01-04,2,-1')
    const { rows, report } = normalizeSales(table, mapping)
    expect(rows).toEqual([{ product: 'Tea', observed_on: '2026-01-01', price: 3.5, units: 40 }])
    expect(report.duplicates_merged).toBe(1)
    expect(report.rows_kept).toBe(1)
    expect(report.rows_rejected).toBe(4)
    expect(report.rejections.map((r) => r.reason)).toContain('negative units (returns are not used)')
  })
})

describe('normalizeInventory', () => {
  it('keeps the last count for a repeated product-day and optional reorder points', () => {
    const table = parseCsv('p,d,s,r\nTea,2026-01-01,5,\nTea,2026-01-01,9,3\nCoffee,2026-01-01,-2,')
    const { rows, report } = normalizeInventory(table, { product: 0, date: 1, stock_on_hand: 2, reorder_point: 3 })
    expect(rows).toEqual([{ product: 'Tea', observed_on: '2026-01-01', stock_on_hand: 9, reorder_point: 3 }])
    expect(report.rows_rejected).toBe(1)
  })
})

describe('guessMapping priorities', () => {
  it('prefers a product name over a stock code regardless of column order', () => {
    const m = guessMapping('sales', ['Invoice', 'StockCode', 'Description', 'Quantity', 'InvoiceDate', 'Price'])
    expect(m.product).toBe(2)
  })
})

describe('zero-sales days', () => {
  it('keeps a day with no sales instead of rejecting it', () => {
    const t = parseCsv('p,d,pr,u\nTea,2026-01-01,2,0\nTea,2026-01-02,2,5')
    const { rows, report } = normalizeSales(t, { product: 0, date: 1, price: 2, units: 3 })
    expect(rows).toEqual([
      { product: 'Tea', observed_on: '2026-01-01', price: 2, units: 0 },
      { product: 'Tea', observed_on: '2026-01-02', price: 2, units: 5 },
    ])
    expect(report.rows_rejected).toBe(0)
  })
})
