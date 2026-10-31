'use client'

import { useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon, type IconName } from '@/app/_ui/icons'
import type { ProductElasticity } from '@/lib/stats/elasticity'
import {
  MIN_CHANGE,
  MIN_HOLD_DAYS,
  buildHistory,
  explainHistory,
  fmtPrice,
  type HistoryRow,
  type PriceHistory,
} from '@/lib/stats/price-history'
import { verdictFor, type VerdictKind } from '@/lib/verdict'

// ---------------------------------------------------------------------------------------------
// The reaction bar: how strongly customers pulled back when this product's price went up.
// Left is a strong reaction, right is barely any. The tick at -1 is break-even: to its left a rise
// cuts takings, to its right a rise lifts them. The band is the range the data supports.

const SCALE_MIN = -3
const SCALE_MAX = 0
const pos = (v: number) => Math.min(100, Math.max(0, ((v - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100))

export function ReactionBar({ point, lo, hi, name }: { point: number; lo: number; hi: number; name: string }) {
  const off = point < SCALE_MIN
  const label = `${name}: elasticity ${point.toFixed(2)}, likely between ${lo.toFixed(2)} and ${hi.toFixed(2)}. Below minus 1, a price rise cuts takings; above minus 1, it lifts them.`
  return (
    <div className="mt-4">
      <div role="img" aria-label={label} className="relative h-6">
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-stone-200" />
        <div
          className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-blue-600/40"
          style={{ left: `${pos(lo)}%`, width: `${Math.max(1, pos(hi) - pos(lo))}%` }}
        />
        <div className="absolute top-1/2 h-5 w-0.5 -translate-y-1/2 bg-stone-500" style={{ left: `${pos(-1)}%` }} />
        <div
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-700 shadow"
          style={{ left: `${pos(point)}%` }}
        />
        {off && (
          <span aria-hidden="true" className="absolute left-0 top-1/2 -translate-y-1/2 text-xs font-bold text-blue-700">
            ◂
          </span>
        )}
      </div>
      <div className="mt-1 flex text-[11px] leading-tight text-stone-600" aria-hidden="true">
        <span style={{ width: `${pos(-1)}%` }} className="pr-2">
          Reacts strongly: a rise cuts takings
        </span>
        <span style={{ width: `${100 - pos(-1)}%` }} className="pl-2 text-right">
          Barely reacts: a rise lifts takings
        </span>
      </div>
      <p className="mt-2 font-mono text-sm tabular-nums text-stone-800">
        {point.toFixed(2)}
        <span className="text-stone-600">
          {' '}
          likely {lo.toFixed(2)} to {hi.toFixed(2)}
        </span>
        {off && <span className="text-stone-600"> (past the left edge)</span>}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// The price-history strip: the price over time as steps, a pin on every change, and ghost pins in
// a dashed zone for the changes still needed. Bars underneath are average units a day at each price.

const W = 640
const H = 156
const LEFT = 10
const RIGHT = 10
const PRICE_TOP = 14
const PRICE_BOTTOM = 92
const BARS_TOP = 106
const BARS_BOTTOM = 148
const DAY_MS = 86_400_000
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)

export function PriceHistoryStrip({ product, history }: { product: string; history: PriceHistory }) {
  if (history.runs.length === 0 || history.first === null) return null
  const ghosts = history.still_needed
  const plotRight = W - RIGHT
  const dataRight = ghosts > 0 ? LEFT + (plotRight - LEFT) * 0.76 : plotRight
  const day0 = dayNumber(history.first)
  const span = Math.max(1, history.span_days)
  const x = (iso: string) => LEFT + ((dayNumber(iso) - day0) / span) * (dataRight - LEFT)
  const xEnd = (iso: string) => LEFT + ((dayNumber(iso) + 1 - day0) / span) * (dataRight - LEFT)

  const lo = history.price_min
  const hi = history.price_max
  const pad = hi === lo ? Math.max(1, hi * 0.05) : (hi - lo) * 0.18
  const y = (price: number) => PRICE_BOTTOM - ((price - (lo - pad)) / (hi + pad - (lo - pad))) * (PRICE_BOTTOM - PRICE_TOP)

  let d = ''
  history.runs.forEach((r, i) => {
    d += i === 0 ? `M${x(r.from).toFixed(1)} ${y(r.price).toFixed(1)}` : `V${y(r.price).toFixed(1)}`
    d += `H${xEnd(r.to).toFixed(1)}`
  })

  const perDay = history.runs.map((r) => r.units / Math.max(1, r.days))
  const maxUnits = Math.max(...perDay, 1)
  const counted = history.qualifying
  const summary = `Price history for ${product}: ${history.runs.length} price level${history.runs.length === 1 ? '' : 's'} between ${fmtPrice(lo)} and ${fmtPrice(hi)} over ${history.span_days} days. ${counted} price change${counted === 1 ? '' : 's'} counted${ghosts > 0 ? `, ${ghosts} more needed` : ''}.`

  const zoneLeft = dataRight + 8
  const ghostX = (i: number) => zoneLeft + ((plotRight - zoneLeft) * (i + 1)) / (ghosts + 1)

  return (
    <figure className="mt-4">
      <p className="mb-1 flex flex-wrap justify-between gap-x-3 text-xs text-stone-600">
        <span>
          Price {fmtPrice(lo)} to {fmtPrice(hi)}
        </span>
        <span>{history.span_days} days</span>
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="h-auto w-full">
        {ghosts > 0 && (
          <rect
            x={zoneLeft}
            y={PRICE_TOP - 6}
            width={plotRight - zoneLeft}
            height={BARS_BOTTOM - PRICE_TOP + 6}
            rx={10}
            className="fill-stone-50 stroke-stone-400"
            strokeDasharray="4 4"
          />
        )}
        {history.runs.map((r, i) => {
          const h = (perDay[i] / maxUnits) * (BARS_BOTTOM - BARS_TOP)
          return (
            <rect
              key={r.from}
              x={x(r.from) + 1}
              y={BARS_BOTTOM - h}
              width={Math.max(1, xEnd(r.to) - x(r.from) - 2)}
              height={Math.max(1, h)}
              className="fill-stone-300"
            />
          )
        })}
        <path d={d} fill="none" className="stroke-stone-900" strokeWidth={2} strokeLinejoin="round" />
        {history.changes.map((c) => (
          <circle
            key={c.on}
            cx={x(c.on)}
            cy={y(c.to_price)}
            r={6}
            strokeWidth={2.5}
            className={c.counts ? 'fill-blue-600 stroke-white' : 'fill-white stroke-stone-500'}
          />
        ))}
        {Array.from({ length: ghosts }, (_, i) => (
          <circle
            key={i}
            cx={ghostX(i)}
            cy={(PRICE_TOP + PRICE_BOTTOM) / 2}
            r={6}
            strokeWidth={2}
            strokeDasharray="3 3"
            className="fill-white stroke-blue-700"
          />
        ))}
      </svg>
      <p className="flex justify-between text-xs tabular-nums text-stone-600">
        <span>{history.first}</span>
        <span>{history.last}</span>
      </p>
      <figcaption className="mt-2 space-y-2 text-sm text-stone-700">
        <p>{explainHistory(history)}</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-white bg-blue-600 ring-1 ring-stone-300" />
            Counted change
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-stone-500 bg-white" />
            Did not count
          </li>
          {ghosts > 0 && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-dashed border-blue-700 bg-white" />
              Still needed
            </li>
          )}
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-sm bg-stone-300" />
            Average units a day at each price
          </li>
        </ul>
        <p className="text-xs text-stone-600">
          A change counts when it moves the price by {Math.round(MIN_CHANGE * 100)}% or more and both the old and new price
          hold for {MIN_HOLD_DAYS / 7} weeks. Promotions and short dips do not count.
        </p>
      </figcaption>
    </figure>
  )
}

// ---------------------------------------------------------------------------------------------
// One card per product: the verdict first, the numbers behind it second.

export const KIND_STYLE: Record<VerdictKind, { chip: string; icon: IconName; label: string }> = {
  try_rise: { chip: 'bg-blue-50 text-blue-800', icon: 'trend', label: 'Room to try' },
  hold: { chip: 'bg-amber-50 text-amber-900', icon: 'shield', label: 'Careful' },
  test: { chip: 'bg-stone-100 text-stone-700', icon: 'refresh', label: 'Not proven yet' },
}

type Loaded = { state: 'loading' } | { state: 'error' } | { state: 'ready'; history: PriceHistory }

export function ProductCard({ p, loadHistory }: { p: ProductElasticity; loadHistory: (product: string) => Promise<HistoryRow[]> }) {
  const v = verdictFor(p)
  const kind = KIND_STYLE[v.kind]
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && !loaded) {
      setLoaded({ state: 'loading' })
      loadHistory(p.product).then(
        (rows) => setLoaded({ state: 'ready', history: buildHistory(rows) }),
        () => setLoaded({ state: 'error' }),
      )
    }
  }

  return (
    <li className="flex flex-col rounded-2xl border border-stone-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-stone-900">{p.product}</h3>
        <span className="shrink-0 text-xs tabular-nums text-stone-600">{p.n} days with sales</span>
      </div>

      <p className={`mt-3 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${kind.chip}`}>
        <Icon name={kind.icon} className="h-3.5 w-3.5" />
        {kind.label}
      </p>
      <p className="mt-2 font-serif text-3xl leading-tight text-stone-900">{v.headline}</p>
      <p className="mt-2 text-sm leading-relaxed text-stone-700">{v.reason}</p>

      {p.elasticity !== null && p.ci_low !== null && p.ci_high !== null && (
        <ReactionBar point={p.elasticity} lo={p.ci_low} hi={p.ci_high} name={p.product} />
      )}

      {v.step && <p className="mt-4 rounded-xl bg-stone-50 p-3 text-sm leading-relaxed text-stone-800">{v.step}</p>}

      <div className="mt-auto" />
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={`mt-4 flex min-h-11 w-fit items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100 ${focusRing}`}
      >
        <Icon name="chevron" className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
        {open ? 'Hide the price history' : 'See the price history'}
      </button>

      {open && (
        <div>
          {loaded?.state === 'loading' && <p className="mt-2 text-sm text-stone-600">Loading the price history</p>}
          {loaded?.state === 'error' && (
            <p className="mt-2 text-sm text-red-800">The price history did not load. Close this and open it again.</p>
          )}
          {loaded?.state === 'ready' && <PriceHistoryStrip product={p.product} history={loaded.history} />}
          <p className="mt-3 text-xs text-stone-600">
            Evidence: how this product sold in your own history. It is not a controlled test, so a promotion, a holiday or a
            rival can look like a price effect.
          </p>
        </div>
      )}
    </li>
  )
}

export function ProductCards({
  products,
  loadHistory,
}: {
  products: ProductElasticity[]
  loadHistory: (product: string) => Promise<HistoryRow[]>
}) {
  // Products with something to act on come first; the rest keep their order (biggest sellers first).
  const rank = (p: ProductElasticity) => (verdictFor(p).kind === 'test' ? 1 : 0)
  const ordered = products.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p)
  return (
    <ul role="list" className="grid gap-4 md:grid-cols-2">
      {ordered.map((p) => (
        <ProductCard key={p.product} p={p} loadHistory={loadHistory} />
      ))}
    </ul>
  )
}
