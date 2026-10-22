// CSV intake: parse, guess the column mapping, and validate rows. Runs in the browser (for the
// confirm-the-columns step) and on the server (never trust the client's validation).

export type Kind = 'sales' | 'inventory'

export type FieldSpec = { key: string; label: string; required: boolean; aliases: string[] }

export const FIELDS: Record<Kind, FieldSpec[]> = {
  sales: [
    { key: 'product', label: 'Product', required: true, aliases: ['product', 'item', 'name', 'description', 'sku', 'article', 'stockcode'] },
    { key: 'date', label: 'Date', required: true, aliases: ['date', 'day', 'invoicedate', 'orderdate', 'saledate', 'soldon', 'time'] },
    { key: 'price', label: 'Price', required: true, aliases: ['price', 'unitprice', 'priceperunit', 'sellingprice', 'rate'] },
    { key: 'units', label: 'Units sold', required: true, aliases: ['units', 'quantity', 'qty', 'unitssold', 'sold', 'count'] },
  ],
  inventory: [
    { key: 'product', label: 'Product', required: true, aliases: ['product', 'item', 'name', 'description', 'sku', 'article', 'stockcode'] },
    { key: 'date', label: 'Date', required: true, aliases: ['date', 'day', 'asof', 'counted', 'time'] },
    { key: 'stock_on_hand', label: 'Units on hand', required: true, aliases: ['stockonhand', 'stock', 'onhand', 'quantityonhand', 'inventory', 'units', 'qty'] },
    { key: 'reorder_point', label: 'Reorder point', required: false, aliases: ['reorderpoint', 'reorderlevel', 'minimum', 'min', 'reorder'] },
  ],
}

export const MAX_ROWS = 25_000

export type Table = { headers: string[]; rows: string[][] }

/** RFC 4180-ish parser: quoted fields, escaped quotes, CRLF, BOM, and comma/semicolon/tab delimiters. */
export function parseCsv(input: string): Table {
  const text = input.replace(/^﻿/, '')
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = [',', ';', '\t'].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  )

  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === delimiter) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some((f) => f.trim() !== '')) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some((f) => f.trim() !== '')) rows.push(row)

  const [headers = [], ...body] = rows
  return { headers: headers.map((h) => h.trim()), rows: body }
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Maps each field to the header that best matches it, or null. Each header is used once. */
export function guessMapping(kind: Kind, headers: string[]): Record<string, number | null> {
  const taken = new Set<number>()
  const mapping: Record<string, number | null> = {}
  for (const spec of FIELDS[kind]) {
    let found: number | null = null
    // Aliases are listed in priority order (a product name beats a stock code); exact matches beat partial.
    for (const exact of [true, false]) {
      for (const alias of spec.aliases) {
        if (found !== null) break
        headers.forEach((h, i) => {
          if (found !== null || taken.has(i)) return
          const s = squash(h)
          if (exact ? s === alias : s.includes(alias)) found = i
        })
      }
      if (found !== null) break
    }
    if (found !== null) taken.add(found)
    mapping[spec.key] = found
  }
  return mapping
}

export function parseNumber(raw: string): number | null {
  let s = raw.trim().replace(/[\s ]/g, '').replace(/^[$€£¥₦]|[$€£¥₦]$/g, '')
  if (!s) return null
  // "1.234,56" (European) vs "1,234.56"
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (s.includes(',')) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.')
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Returns YYYY-MM-DD or null. Accepts ISO, and d/m/y or m/d/y when unambiguous (day > 12). */
export function parseDate(raw: string): string | null {
  const s = raw.trim()
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/)
  let y: number, m: number, d: number
  if (iso) {
    ;[y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  } else {
    const parts = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[T\s].*)?$/)
    if (!parts) return null
    const a = Number(parts[1])
    const b = Number(parts[2])
    y = Number(parts[3])
    if (y < 100) y += 2000
    if (a > 12) [d, m] = [a, b]
    else if (b > 12) [m, d] = [a, b]
    else return null // 03/04/2025 could be either; refuse rather than guess
  }
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
  if (y < 1990 || y > 2100) return null
  return date.toISOString().slice(0, 10)
}

export type SalesRow = { product: string; observed_on: string; price: number; units: number }
export type InventoryRow = { product: string; observed_on: string; stock_on_hand: number; reorder_point: number | null }

export type Rejection = { reason: string; count: number; example_row: number }

export type IntakeReport = {
  kind: Kind
  rows_read: number
  rows_kept: number
  rows_rejected: number
  rejections: Rejection[]
  date_from: string | null
  date_to: string | null
  products: number
  duplicates_merged: number
}

function tally(rejections: Map<string, Rejection>, reason: string, row: number) {
  const r = rejections.get(reason)
  if (r) r.count++
  else rejections.set(reason, { reason, count: 1, example_row: row })
}

function finish<T extends { product: string; observed_on: string }>(
  kind: Kind,
  rowsRead: number,
  kept: T[],
  rejections: Map<string, Rejection>,
  duplicates: number,
): IntakeReport {
  const dates = kept.map((r) => r.observed_on).sort()
  return {
    kind,
    rows_read: rowsRead,
    rows_kept: kept.length,
    rows_rejected: rowsRead - kept.length - duplicates,
    rejections: [...rejections.values()].sort((a, b) => b.count - a.count),
    date_from: dates[0] ?? null,
    date_to: dates[dates.length - 1] ?? null,
    products: new Set(kept.map((r) => r.product.toLowerCase())).size,
    duplicates_merged: duplicates,
  }
}

const cell = (row: string[], i: number | null) => (i === null ? '' : (row[i] ?? '').trim())

export function normalizeSales(table: Table, mapping: Record<string, number | null>) {
  const rejections = new Map<string, Rejection>()
  const merged = new Map<string, { product: string; observed_on: string; revenue: number; units: number; firstPrice: number }>()
  let duplicates = 0
  table.rows.forEach((row, idx) => {
    const line = idx + 2
    const product = cell(row, mapping.product)
    const date = parseDate(cell(row, mapping.date))
    const price = parseNumber(cell(row, mapping.price))
    const units = parseNumber(cell(row, mapping.units))
    if (!product) return tally(rejections, 'no product name', line)
    if (!date) return tally(rejections, 'date not understood (use YYYY-MM-DD)', line)
    if (price === null || price <= 0) return tally(rejections, 'price missing or not above zero', line)
    if (units === null) return tally(rejections, 'units missing or not a number', line)
    if (units < 0) return tally(rejections, 'negative units (returns are not used)', line)
    const key = `${product.toLowerCase()}|${date}`
    const prev = merged.get(key)
    if (prev) {
      prev.revenue += price * units
      prev.units += units
      duplicates++
    } else merged.set(key, { product, observed_on: date, revenue: price * units, units, firstPrice: price })
  })
  // Same product on the same day becomes one row at the unit-weighted average price.
  const rows: SalesRow[] = []
  for (const m of merged.values()) {
    // A day with no sales is still a real observation; it keeps the listed price.
    const price = m.units > 0 ? m.revenue / m.units : m.firstPrice
    rows.push({ product: m.product, observed_on: m.observed_on, price: round(price, 6), units: m.units })
  }
  return { rows, report: finish('sales', table.rows.length, rows, rejections, duplicates) }
}

export function normalizeInventory(table: Table, mapping: Record<string, number | null>) {
  const rejections = new Map<string, Rejection>()
  const latest = new Map<string, InventoryRow>()
  let duplicates = 0
  table.rows.forEach((row, idx) => {
    const line = idx + 2
    const product = cell(row, mapping.product)
    const date = parseDate(cell(row, mapping.date))
    const stock = parseNumber(cell(row, mapping.stock_on_hand))
    const reorderRaw = cell(row, mapping.reorder_point)
    const reorder = reorderRaw ? parseNumber(reorderRaw) : null
    if (!product) return tally(rejections, 'no product name', line)
    if (!date) return tally(rejections, 'date not understood (use YYYY-MM-DD)', line)
    if (stock === null || stock < 0) return tally(rejections, 'units on hand missing or negative', line)
    if (reorderRaw && (reorder === null || reorder < 0)) return tally(rejections, 'reorder point is not a number', line)
    const key = `${product.toLowerCase()}|${date}`
    if (latest.has(key)) duplicates++
    latest.set(key, { product, observed_on: date, stock_on_hand: stock, reorder_point: reorder })
  })
  const rows = [...latest.values()]
  return { rows, report: finish('inventory', table.rows.length, rows, rejections, duplicates) }
}

export function missingRequired(kind: Kind, mapping: Record<string, number | null>): string[] {
  return FIELDS[kind].filter((f) => f.required && mapping[f.key] === null).map((f) => f.label)
}

function round(n: number, dp: number) {
  const f = 10 ** dp
  return Math.round(n * f) / f
}
