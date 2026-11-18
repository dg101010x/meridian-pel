'use client'

// Small hand-built SVG charts for the showcase. Lines and bands are drawn in a stretched SVG; every
// piece of text and every round marker is HTML positioned by percent, so labels stay readable at
// phone width instead of shrinking with the viewBox.

import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { MIN_HOLD_DAYS, fmtDate, fmtInt, fmtNum, fmtPct, type DayPoint, type ProductInfo, type WindowFit } from './model'

const VB_W = 1000
/** Rounded percent for inline styles, so server and browser maths agree to the last digit (no hydration mismatch). */
const P = (v: number) => `${Math.round(v * 1000) / 1000}%`
/** Rounded SVG coordinate, for the same reason. */
const R = (v: number) => (Math.round(v * 10) / 10).toString()
const VB_H = 100

function nearestIndex(e: PointerEvent<HTMLElement>, count: number): number {
  const box = e.currentTarget.getBoundingClientRect()
  const x = (e.clientX - box.left) / Math.max(1, box.width)
  return Math.max(0, Math.min(count - 1, Math.round(x * (count - 1))))
}

function stepKeys(e: KeyboardEvent<HTMLElement>, i: number, count: number, set: (i: number) => void) {
  if (e.key === 'ArrowRight') set(Math.min(count - 1, i + 1))
  else if (e.key === 'ArrowLeft') set(Math.max(0, i - 1))
  else if (e.key === 'Home') set(0)
  else if (e.key === 'End') set(count - 1)
  else return
  e.preventDefault()
}

// ---------------------------------------------------------------------------------------------
// Price and sales over time: two panels on one time axis (never two y-scales on one plot).

export function SalesChart({ p }: { p: ProductInfo }) {
  const days = p.days
  const n = days.length
  const [hover, setHover] = useState<number | null>(null)
  if (n < 2) return null

  const x = (i: number) => (i / (n - 1)) * 100
  const prices = days.map((d) => d.price)
  const lo = Math.min(...prices)
  const hi = Math.max(...prices)
  const pad = hi === lo ? Math.max(1, hi * 0.06) : (hi - lo) * 0.2
  const py = (v: number) => 100 - ((v - (lo - pad)) / (hi + pad - (lo - pad))) * 100
  const maxUnits = Math.max(1, ...days.map((d) => d.units))
  const uy = (v: number) => 100 - (v / maxUnits) * 92

  let pricePath = ''
  days.forEach((d, i) => {
    const xv = (x(i) / 100) * VB_W
    const yv = (py(d.price) / 100) * VB_H
    pricePath += i === 0 ? `M${xv.toFixed(1)} ${yv.toFixed(1)}` : `H${xv.toFixed(1)}V${yv.toFixed(1)}`
  })

  // A 7-day average over the daily bars, so the trend is readable through the noise.
  const avg = days.map((_, i) => {
    const w = days.slice(Math.max(0, i - 6), i + 1)
    return w.reduce((s, d) => s + d.units, 0) / w.length
  })
  const avgPath = avg.map((v, i) => `${i === 0 ? 'M' : 'L'}${((x(i) / 100) * VB_W).toFixed(1)} ${((uy(v) / 100) * VB_H).toFixed(1)}`).join('')

  // Contiguous promotion spans, shaded across both panels.
  const spans: { from: number; to: number }[] = []
  days.forEach((d, i) => {
    if (!d.brief) return
    const last = spans[spans.length - 1]
    if (last && last.to === i - 1) last.to = i
    else spans.push({ from: i, to: i })
  })
  const half = 50 / (n - 1)
  const idxOf = (iso: string) => days.findIndex((d) => d.date === iso)

  const active: DayPoint | null = hover === null ? null : days[hover]
  const label = `${p.name}: daily price and units sold from ${fmtDate(days[0].date)} to ${fmtDate(days[n - 1].date)}. Price between ${fmtInt(lo)} and ${fmtInt(hi)}. ${p.regular.length} regular price change${p.regular.length === 1 ? '' : 's'} and ${spans.length} short promotion${spans.length === 1 ? '' : 's'}.`

  const shade = (top: boolean) =>
    spans.map((s) => (
      <div
        key={`${top}-${s.from}`}
        aria-hidden="true"
        className="absolute inset-y-0 bg-orange-100"
        style={{ left: P(Math.max(0, x(s.from) - half)), width: P(x(s.to) - x(s.from) + 2 * half) }}
      />
    ))

  return (
    <figure>
      <p className="min-h-10 text-xs leading-snug text-stone-700 sm:min-h-5" aria-live="polite">
        {active ? (
          <>
            <span className="font-semibold text-stone-900">{fmtDate(active.date)}</span>: price{' '}
            <span className="font-mono">{fmtInt(active.price)}</span>, <span className="font-mono">{fmtInt(active.units)}</span> sold
            {active.brief && <span className="font-semibold text-orange-800"> (short promotion, not counted)</span>}
          </>
        ) : (
          <span className="text-stone-600">Move across the chart (or focus it and use the arrow keys) to read any day.</span>
        )}
      </p>

      <div
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={(e) => setHover(nearestIndex(e, n))}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => stepKeys(e, hover ?? n - 1, n, setHover)}
        onBlur={() => setHover(null)}
        className={`relative mt-2 touch-pan-y select-none rounded-xl ${focusRing}`}
      >
        <div className="flex items-end justify-between text-[11px] font-semibold uppercase tracking-wider text-stone-500">
          <span>Price</span>
          <span className="font-mono normal-case tracking-normal">
            {fmtInt(lo)} to {fmtInt(hi)}
          </span>
        </div>
        <div className="relative mt-1 h-28 border-b border-stone-200 sm:h-32">
          {shade(true)}
          <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            <path d={pricePath} fill="none" className="stroke-stone-900" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          {p.regular.map((c) => {
            const i = idxOf(c.on)
            if (i < 0) return null
            return (
              <span
                key={c.on}
                aria-hidden="true"
                className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-600 shadow"
                style={{ left: P(x(i)), top: P(py(c.to_price)) }}
              />
            )
          })}
          {p.history.runs
            .filter((r) => r.days >= MIN_HOLD_DAYS)
            .map((r) => {
              const a = idxOf(r.from)
              const b = idxOf(r.to)
              if (a < 0 || b < 0) return null
              return (
                <span
                  key={`lbl-${r.from}`}
                  aria-hidden="true"
                  className="absolute -translate-x-1/2 -translate-y-full pb-1 font-mono text-[11px] text-stone-600"
                  style={{ left: P((x(a) + x(b)) / 2), top: P(py(r.price)) }}
                >
                  {fmtInt(r.price)}
                </span>
              )
            })}
          {hover !== null && <Cursor left={x(hover)} />}
          {active && (
            <span
              aria-hidden="true"
              className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-stone-900"
              style={{ left: P(x(hover!)), top: P(py(active.price)) }}
            />
          )}
        </div>

        <div className="mt-3 flex items-end justify-between text-[11px] font-semibold uppercase tracking-wider text-stone-500">
          <span>Units sold a day</span>
          <span className="font-mono normal-case tracking-normal">up to {fmtInt(maxUnits)}</span>
        </div>
        <div className="relative mt-1 h-24 border-b border-stone-300 sm:h-28">
          {shade(false)}
          <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
            {days.map((d, i) => {
              const w = VB_W / n
              const top = (uy(d.units) / 100) * VB_H
              return <rect key={d.date} x={R((x(i) / 100) * VB_W - w * 0.35)} y={R(top)} width={R(w * 0.7)} height={R(VB_H - top)} className="fill-stone-300" />
            })}
            <path d={avgPath} fill="none" className="stroke-stone-800" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          {hover !== null && <Cursor left={x(hover)} />}
        </div>
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-stone-600">
          <span>{fmtDate(days[0].date)}</span>
          <span>{fmtDate(days[n - 1].date)}</span>
        </div>
      </div>

      <figcaption>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-stone-600">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-4 bg-stone-900" /> Price
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-white bg-blue-600 ring-1 ring-stone-300" /> Regular price change (counts)
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-4 rounded-sm bg-orange-100 ring-1 ring-orange-200" /> Short promotion (does not count)
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-1.5 bg-stone-300" /> Units each day
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-4 bg-stone-800" /> 7-day average
          </li>
        </ul>
      </figcaption>
    </figure>
  )
}

function Cursor({ left }: { left: number }) {
  return <span aria-hidden="true" className="absolute inset-y-0 w-px bg-stone-500" style={{ left: P(left) }} />
}

// ---------------------------------------------------------------------------------------------
// The price-run table: the same history as numbers, for screen readers and anyone who prefers them.

export function RunsTable({ p }: { p: ProductInfo }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[22rem] text-left text-xs">
        <caption className="sr-only">Price levels for {p.name}</caption>
        <thead className="text-stone-500">
          <tr>
            <th scope="col" className="py-1.5 pr-3 font-semibold">From</th>
            <th scope="col" className="py-1.5 pr-3 font-semibold">Days</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Price</th>
            <th scope="col" className="py-1.5 text-right font-semibold">Units a day</th>
          </tr>
        </thead>
        <tbody className="tabular-nums text-stone-800">
          {p.history.runs.map((r) => (
            <tr key={r.from} className="border-t border-stone-100">
              <td className="py-1.5 pr-3">{fmtDate(r.from)}</td>
              <td className="py-1.5 pr-3">{r.days}</td>
              <td className="py-1.5 pr-3 text-right font-mono">{fmtInt(r.price)}</td>
              <td className="py-1.5 text-right font-mono">{(r.units / Math.max(1, r.days)).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// How the range narrows: x is days of history used, y is the elasticity. The band is the 95% range
// of the line through those days. Blue where the estimator would publish it, grey where it refuses.

export function CertaintyChart({
  curve,
  days,
  changeDays,
  name,
}: {
  curve: WindowFit[]
  days: number
  changeDays: number[]
  name: string
}) {
  const fits = curve.filter((c) => c.raw !== null)
  if (curve.length < 2) return null
  const first = curve[0].days
  const last = curve[curve.length - 1].days
  const x = (d: number) => ((d - first) / Math.max(1, last - first)) * 100
  const lows = fits.map((c) => c.raw!.low)
  const highs = fits.map((c) => c.raw!.high)
  const yMin = Math.max(-3.5, Math.min(-1.2, ...lows))
  const yMax = Math.min(1.5, Math.max(0.2, ...highs))
  const y = (v: number) => (1 - (Math.min(yMax, Math.max(yMin, v)) - yMin) / (yMax - yMin)) * 100

  // Split into contiguous segments that share the same "would publish" state.
  type Seg = { published: boolean; pts: WindowFit[] }
  const segs: Seg[] = []
  for (const c of curve) {
    if (!c.raw) continue
    const pub = c.published !== null && c.published.status !== 'insufficient'
    const prev = segs[segs.length - 1]
    if (prev && prev.published === pub && prev.pts[prev.pts.length - 1].days === c.days - 1) prev.pts.push(c)
    else {
      // Overlap by one point so the band has no gap where the colour changes.
      const join = prev && prev.pts[prev.pts.length - 1].days === c.days - 1 ? [prev.pts[prev.pts.length - 1]] : []
      segs.push({ published: pub, pts: [...join, c] })
    }
  }
  const X = (d: number) => (x(d) / 100) * VB_W
  const Y = (v: number) => (y(v) / 100) * VB_H
  const band = (pts: WindowFit[]) =>
    `M${pts.map((c) => `${X(c.days).toFixed(1)} ${Y(c.raw!.high).toFixed(1)}`).join('L')}L${[...pts]
      .reverse()
      .map((c) => `${X(c.days).toFixed(1)} ${Y(c.raw!.low).toFixed(1)}`)
      .join('L')}Z`
  const line = (pts: WindowFit[]) => `M${pts.map((c) => `${X(c.days).toFixed(1)} ${Y(c.raw!.slope).toFixed(1)}`).join('L')}`

  const at = curve.find((c) => c.days === days) ?? curve[curve.length - 1]
  const firstFit = fits[0]
  const label = `${name}: the 95% range of the price effect, using the first ${first} to ${last} days of sales. ${
    firstFit ? `With ${firstFit.days} days it spans ${fmtNum(firstFit.raw!.low)} to ${fmtNum(firstFit.raw!.high)}. ` : ''
  }With all ${last} days it spans ${fits.length ? `${fmtNum(fits[fits.length - 1].raw!.low)} to ${fmtNum(fits[fits.length - 1].raw!.high)}` : 'nothing'}. The cursor is at ${days} days.`
  const ticks = [0, -1, -2, -3].filter((t) => t >= yMin && t <= yMax)

  return (
    <figure>
      <div role="img" aria-label={label} className="relative">
        <div className="relative ml-9 h-56 border-b border-l border-stone-300 sm:h-64">
          {ticks.map((t) => (
            <div key={t} aria-hidden="true" className="absolute inset-x-0" style={{ top: P(y(t)) }}>
              <div className={`h-px w-full ${t === -1 ? 'bg-stone-400' : 'bg-stone-200'}`} />
              <span className="absolute -left-9 w-7 -translate-y-1/2 text-right font-mono text-[11px] text-stone-500">{fmtNum(t, 0)}</span>
            </div>
          ))}
          <span aria-hidden="true" className="absolute right-1 -translate-y-full pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-stone-500" style={{ top: P(y(-1)) }}>
            Break-even
          </span>
          <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
            {segs.map((s, i) => (
              <path key={`b${i}`} d={band(s.pts)} className={s.published ? 'fill-blue-600/25' : 'fill-stone-300/60'} />
            ))}
            {segs.map((s, i) => (
              <path
                key={`l${i}`}
                d={line(s.pts)}
                fill="none"
                className={s.published ? 'stroke-blue-700' : 'stroke-stone-500'}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            ))}
          </svg>
          {changeDays
            .filter((d) => d >= first && d <= last)
            .map((d) => (
              <span
                key={d}
                aria-hidden="true"
                className="absolute bottom-0 h-2.5 w-2.5 -translate-x-1/2 translate-y-1/2 rotate-45 border-2 border-white bg-blue-600"
                style={{ left: P(x(d)) }}
              />
            ))}
          <span aria-hidden="true" className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-orange-600" style={{ left: P(x(at.days)) }} />
          {at.raw && (
            <span
              aria-hidden="true"
              className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-orange-600 shadow"
              style={{ left: P(x(at.days)), top: P(y(at.raw.slope)) }}
            />
          )}
        </div>
        <div className="ml-9 mt-2 flex justify-between text-[11px] tabular-nums text-stone-600" aria-hidden="true">
          <span>{first} days</span>
          <span>{last} days of history</span>
        </div>
      </div>
      <figcaption>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-stone-600">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-4 rounded-sm bg-blue-600/25 ring-1 ring-blue-300" /> Likely range, published
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-4 rounded-sm bg-stone-300/60 ring-1 ring-stone-300" /> Raw range the model refuses to publish
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rotate-45 bg-blue-600" /> A regular price change happens
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-0.5 bg-orange-600" /> Your slider
          </li>
        </ul>
      </figcaption>
    </figure>
  )
}

// ---------------------------------------------------------------------------------------------
// Takings change across the whole slider range: a band, never a single line.

export function TakingsBand({
  points,
  pct,
}: {
  points: { pct: number; low: number; mid: number; high: number }[]
  pct: number
}) {
  if (points.length < 2) return null
  const lo = Math.min(...points.map((p) => p.low), -0.02)
  const hi = Math.max(...points.map((p) => p.high), 0.02)
  const span = Math.max(Math.abs(lo), Math.abs(hi)) * 1.1
  const first = points[0].pct
  const last = points[points.length - 1].pct
  const x = (v: number) => ((v - first) / (last - first)) * 100
  const y = (v: number) => (1 - (v + span) / (2 * span)) * 100
  const X = (v: number) => (x(v) / 100) * VB_W
  const Y = (v: number) => (y(v) / 100) * VB_H
  const band = `M${points.map((p) => `${R(X(p.pct))} ${R(Y(p.high))}`).join('L')}L${[...points].reverse().map((p) => `${R(X(p.pct))} ${R(Y(p.low))}`).join('L')}Z`
  const mid = `M${points.map((p) => `${R(X(p.pct))} ${R(Y(p.mid))}`).join('L')}`
  const cur = points.find((p) => p.pct === pct) ?? points[0]
  const label = `Change in takings for price changes from ${first}% to ${last}%. At ${pct}%, takings change by between ${fmtPct(cur.low, 1)} and ${fmtPct(cur.high, 1)}.`
  return (
    <figure>
      <div role="img" aria-label={label} className="relative ml-12">
        <div className="relative h-36 border-l border-stone-300">
          <div aria-hidden="true" className="absolute inset-x-0 h-px bg-stone-400" style={{ top: P(y(0)) }} />
          {[span / 1.1, -span / 1.1].map((t) => (
            <span key={t} aria-hidden="true" className="absolute -left-12 w-10 -translate-y-1/2 text-right font-mono text-[11px] text-stone-500" style={{ top: P(y(t)) }}>
              {fmtPct(t)}
            </span>
          ))}
          <span aria-hidden="true" className="absolute -left-12 w-10 -translate-y-1/2 text-right font-mono text-[11px] text-stone-500" style={{ top: P(y(0)) }}>
            0%
          </span>
          <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
            <path d={band} className="fill-blue-600/20" />
            <path d={mid} fill="none" className="stroke-blue-700" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </svg>
          <span aria-hidden="true" className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-orange-600" style={{ left: P(x(cur.pct)) }} />
          <span
            aria-hidden="true"
            className="absolute w-2 -translate-x-1/2 rounded-full bg-orange-600/30 ring-2 ring-orange-600"
            style={{ left: P(x(cur.pct)), top: P(y(cur.high)), height: P(Math.max(1, y(cur.low) - y(cur.high))) }}
          />
        </div>
        <div className="mt-1 flex justify-between font-mono text-[11px] text-stone-600" aria-hidden="true">
          <span>{fmtPct(first / 100)} price</span>
          <span>0%</span>
          <span>{fmtPct(last / 100)} price</span>
        </div>
      </div>
      <figcaption className="mt-2 text-xs text-stone-600">
        Shaded: how much the money taken could change, given the likely range of the price effect. The line is the best single guess.
      </figcaption>
    </figure>
  )
}
