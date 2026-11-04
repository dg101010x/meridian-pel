'use client'

import Link from 'next/link'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { useBusiness, type Measured } from '@/app/b/[businessId]/business-context'
import { modelLabel } from '@/lib/ai/labels'
import type { Insight } from '@/lib/business'
import type { DataResults } from '@/lib/insights/data'
import { describe, type ElasticityResult } from '@/lib/stats/elasticity'
import { interval90, readEvidence, type EngineResult } from '@/lib/engine'
import type { Forecast } from '@/lib/stats/forecast'
import type { InventoryResult, StockFlag } from '@/lib/stats/inventory'
import { supabase } from '@/lib/supabase'
import { demoSalesRows } from '@/lib/demo'
import { estimateElasticities } from '@/lib/stats/elasticity'
import { forecastDemand } from '@/lib/stats/forecast'
import type { HistoryRow } from '@/lib/stats/price-history'
import { ProductPicker, type Ask } from './picker'
import { Inbox } from './inbox'
import { PricePoints } from './price-points'
import { Runway } from './runway'
import { Tiles } from './tiles'
import { parseView } from '@/lib/view'

// Results come from the shared business provider; uploading happens on the Data page.
export function Workspace({ guidance }: { guidance: ReactNode }) {
  const { business, measured, loaded } = useBusiness()

  const has = Boolean(measured.results.elasticity || measured.results.inventory)
  const hasSales = Boolean(measured.results.elasticity)

  // The price history behind a verdict is read on demand, under the signed-in user's row-level security.
  const loadHistory = useCallback(
    async (product: string): Promise<HistoryRow[]> => {
      const pattern = product.replace(/[\\%_]/g, '\\$&') // match the product name literally, whatever its case
      const { data, error } = await supabase
        .from('sales_observations')
        .select('observed_on,price,units')
        .eq('business_id', business.id)
        .ilike('product', pattern)
        .order('observed_on', { ascending: true })
        .range(0, 1999)
      if (error) throw new Error(error.message)
      return (data ?? []).map((r) => ({ observed_on: r.observed_on as string, price: Number(r.price), units: Number(r.units) }))
    },
    [business.id],
  )

  const ask = useCallback(
    async (product: string, question: string): Promise<string> => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('signed out')
      const res = await fetch('/api/why', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ businessId: business.id, product, question }),
      })
      const body = (await res.json().catch(() => null)) as { answer?: unknown } | null
      if (!res.ok || typeof body?.answer !== 'string') throw new Error('no answer')
      return body.answer
    },
    [business.id],
  )

  const [showDemo, setShowDemo] = useState(false)
  const demo = useMemo(() => {
    if (!showDemo) return null
    const rows = demoSalesRows()
    return {
      results: { elasticity: estimateElasticities(rows), forecast: forecastDemand(rows), inventory: null } as DataResults,
      loadHistory: async (product: string): Promise<HistoryRow[]> => rows.filter((r) => r.product === product),
    }
  }, [showDemo])

  // The owner's view comes pre-written from the engine. Without it (older results, or a reply that does not
  // match), the dashboard looks exactly as before.
  const view = useMemo(() => parseView(measured.results.elasticity?.engine?.view), [measured.results.elasticity])

  return (
    <>
      {view && (
        <>
          <Inbox view={view} />
          <Tiles tiles={view.tiles} />
          <PricePoints view={view} />
          <Runway runway={view.runway} />
        </>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {has ? (
            <details className="rounded-2xl border border-stone-200 bg-white p-4">
              <summary className={`inline-flex min-h-11 cursor-pointer items-center rounded-full px-2 font-semibold text-stone-900 ${focusRing}`}>
                A first read from your profile (guidance, not measured)
              </summary>
              <div className="mt-3">{guidance}</div>
            </details>
          ) : (
            guidance
          )}
        </div>
        <aside aria-label="Your data" className="space-y-4">
          {hasSales ? (
            <p className="text-sm text-stone-600">
              <Link
                href={`/b/${business.id}/data`}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-semibold text-stone-700 underline-offset-4 hover:underline ${focusRing}`}
              >
                <Icon name="upload" className="h-4 w-4" />
                Upload newer data
              </Link>
            </p>
          ) : (
            loaded && (
              <div className="rounded-2xl border border-stone-200 bg-white p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-orange-800">
                  <Icon name="curve" className="h-5 w-5" />
                </span>
                <h2 className="mt-4 font-serif text-3xl">Add your sales history</h2>
                <p className="mt-2 text-sm leading-relaxed text-stone-600">
                  A file with product, date, price and units sold. Each product then gets a measured price verdict and a
                  demand forecast.
                </p>
                <Link
                  href={`/b/${business.id}/data`}
                  className={`mt-5 inline-flex min-h-12 items-center gap-2 rounded-full bg-stone-900 px-6 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}
                >
                  Add your data
                  <Icon name="arrow-right" className="h-4 w-4" />
                </Link>
              </div>
            )
          )}
        </aside>
      </div>
      <MeasuredNumbers measured={measured} has={has} loaded={loaded} loadHistory={loadHistory} ask={ask} demo={demo} onDemo={setShowDemo} />
    </>
  )
}

type Demo = { results: DataResults; loadHistory: (product: string) => Promise<HistoryRow[]> }

function MeasuredNumbers({
  measured,
  has,
  loaded,
  loadHistory,
  ask,
  demo,
  onDemo,
}: {
  measured: Measured
  has: boolean
  loaded: boolean
  loadHistory: (product: string) => Promise<HistoryRow[]>
  ask: Ask
  demo: Demo | null
  onDemo: (on: boolean) => void
}) {
  const { insight } = measured
  const results = demo ? demo.results : measured.results
  return (
    <section aria-labelledby="measured-heading" className="mt-6 rounded-3xl border border-stone-200 bg-white p-6 sm:p-8">
      <p className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-blue-800">
        <Icon name="curve" className="h-3.5 w-3.5" />
        Measured
      </p>
      <h2 id="measured-heading" className="mt-5 font-serif text-3xl sm:text-4xl">
        {demo ? 'A sample shop' : 'What your sales say'}
      </h2>

      {demo && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-4 text-sm text-stone-700">
          <p className="max-w-2xl">
            These are made-up sales for a corner shop, so you can see how Meridian reads a file. Nothing here is from your
            business and nothing is saved.
          </p>
          <button
            type="button"
            onClick={() => onDemo(false)}
            className={`min-h-11 rounded-full bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}
          >
            Close the sample
          </button>
        </div>
      )}

      {!has && !demo && (
        <div className="mt-3 max-w-2xl">
          <p className="leading-relaxed text-stone-600">
            {loaded
              ? 'Nothing yet. After your first sales upload, each product gets a plain verdict and the range behind it. Nothing in this section is ever estimated from your profile.'
              : 'Loading'}
          </p>
          {loaded && (
            <button
              type="button"
              onClick={() => onDemo(true)}
              className={`mt-4 min-h-11 rounded-full border border-stone-300 px-4 text-sm font-semibold text-stone-900 hover:bg-stone-50 ${focusRing}`}
            >
              See a sample shop first
            </button>
          )}
        </div>
      )}

      {results.elasticity && <ProductPicker products={results.elasticity.products} loadHistory={demo ? demo.loadHistory : loadHistory} ask={demo ? null : ask} />}

      {(insight || results.elasticity || results.forecast || results.inventory) && (
        <details className="mt-8 rounded-2xl border border-stone-200 p-4">
          <summary className={`inline-flex min-h-11 cursor-pointer items-center rounded-full px-2 font-semibold text-stone-900 ${focusRing}`}>
            All the details
          </summary>
          {!demo && insight && <Summary insight={insight} />}
          {results.elasticity && <ElasticityTable result={results.elasticity} />}
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            {results.forecast && <ForecastTile forecast={results.forecast} />}
            {results.inventory && <InventoryList inventory={results.inventory} />}
          </div>
        </details>
      )}
    </section>
  )
}

function Summary({ insight }: { insight: Insight }) {
  const fromModel = insight.grounding?.source === 'model'
  const lines = insight.body.split('\n').filter(Boolean)
  return (
    <div className="mt-5 max-w-3xl rounded-2xl bg-stone-50 p-5">
      <div className="space-y-2 leading-relaxed text-stone-800">
        {fromModel ? <p>{lines.join(' ')}</p> : lines.map((l, i) => <p key={i}>{l}</p>)}
      </div>
      <p className="mt-3 text-sm text-stone-600">
        {fromModel
          ? `Worded by ${modelLabel(insight.model)} from the numbers below; every figure is checked against them.`
          : 'These are the computed results, stated as they are.'}
      </p>
    </div>
  )
}

// The LAEE engine's read, shown beside the in-app estimate. It separates promotions and stockouts,
// refuses to give a number when prices did not really change, and says how much of any number rests
// on this business's own sales versus what similar businesses show.
type Interval = ReturnType<typeof interval90>
const at90 = (intervals: { level: number; lower: number; upper: number }[]): Interval =>
  intervals.find((i) => Math.abs(i.level - 0.9) < 1e-9) ?? null
const range90 = (iv: Interval) => (iv ? ` (likely ${iv.lower.toFixed(2)} to ${iv.upper.toFixed(2)})` : '')

function EngineSummary({ engine }: { engine: EngineResult }) {
  const e = engine.business_estimate
  const evidence = readEvidence(engine)
  const combined = engine.prior_adjusted
  // A benchmark is never presented as a measurement of this business.
  const benchmark = engine.prior_only ?? (combined?.is_benchmark ? combined : null)
  const cautious = [combined, benchmark].find((p) => p && !p.guardrails.used_for_price_recommendation)
  return (
    <div className="mb-4 max-w-3xl rounded-2xl border border-stone-200 bg-stone-50 p-4 text-sm leading-relaxed text-stone-700">
      <p className="text-xs font-medium uppercase tracking-wider text-stone-500">Checked by the Meridian engine</p>
      {evidence.rating && (
        <div className="mt-2">
          {evidence.measured ? (
            <p>
              <strong>Before and after your price changes:</strong> {evidence.measured.sentence} Elasticity{' '}
              <strong>{evidence.measured.value.toFixed(2)}</strong>
              {evidence.measured.low !== null && evidence.measured.high !== null
                ? ` (likely ${evidence.measured.low.toFixed(2)} to ${evidence.measured.high.toFixed(2)})`
                : ''}
              .
            </p>
          ) : (
            <p>
              <strong>Before and after your price changes:</strong> not enough yet to give a number.
            </p>
          )}
          <p className="mt-1">
            Strength of evidence: <strong>{evidence.rating.name}</strong> ({evidence.rating.tier} on a scale of 1 to 7,
            where 1 is a planned price test and 7 is nothing measured).
          </p>
          {(evidence.rating.why.length > 0 || evidence.rating.steps.length > 0) && (
            <details className="mt-1">
              <summary className={`inline-flex min-h-11 cursor-pointer items-center rounded-full px-1 font-semibold text-stone-800 ${focusRing}`}>
                Why this rating, and how to strengthen it
              </summary>
              {evidence.rating.why.length > 0 && (
                <ul className="ml-5 list-disc space-y-1">
                  {evidence.rating.why.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
              {evidence.rating.steps.length > 0 && (
                <>
                  <p className="mt-2 font-semibold text-stone-800">To strengthen it</p>
                  <ul className="ml-5 list-disc space-y-1">
                    {evidence.rating.steps.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </>
              )}
              {evidence.rating.sensitivity && <p className="mt-2 text-stone-600">{evidence.rating.sensitivity}</p>}
            </details>
          )}
        </div>
      )}
      {engine.status === 'ok' && e ? (
        <p className="mt-2">
          <strong>Interim estimate:</strong> after setting aside promotion and stockout days, elasticity across{' '}
          {e.n_products} products is <strong>{e.value.toFixed(2)}</strong>
          {range90(interval90(e))}. A first look from comparing sales with prices over time, not a controlled test.
          {e.identification_note ? ` ${e.identification_note}` : ''}
        </p>
      ) : (
        <p className="mt-2">The engine did not give a measured number for this file.</p>
      )}
      {evidence.missing.slice(0, 2).map((m) => (
        <p key={m} className="mt-1 text-stone-600">
          {m}
        </p>
      ))}
      {combined && !combined.is_benchmark && (
        <p className="mt-2">
          Combined with what similar businesses show: <strong>{combined.value.toFixed(2)}</strong>
          {range90(at90(combined.intervals))}. {combined.headline}.
        </p>
      )}
      {benchmark && (
        <p className="mt-2">
          Benchmark for businesses like yours: <strong>{benchmark.value.toFixed(2)}</strong>
          {range90(at90(benchmark.intervals))}. {benchmark.headline}.
        </p>
      )}
      {[combined, benchmark].flatMap((p) => p?.caveats ?? []).slice(0, 2).map((c) => (
        <p key={c} className="mt-1 text-stone-600">
          {c}
        </p>
      ))}
      {cautious && (
        <p className="mt-2 font-medium text-stone-800">
          This is not enough to base a price change on.
          {cautious.guardrails.max_exploratory_step
            ? ` Keep any change to a small test, up to ${Math.round(cautious.guardrails.max_exploratory_step * 100)}%.`
            : ' Keep any change to a small test.'}
        </p>
      )}
      {[...engine.reasons, ...engine.warnings].slice(0, 3).map((r) => (
        <p key={r.code} className="mt-1 text-stone-600">
          {r.message}
        </p>
      ))}
    </div>
  )
}

function ElasticityTable({ result }: { result: ElasticityResult }) {
  const { pooled } = result
  return (
    <div className="mt-4">
      {pooled && (
        <p className="mb-4 max-w-3xl leading-relaxed text-stone-700">
          Across {pooled.products} products, elasticity is{' '}
          <strong>{pooled.elasticity.toFixed(2)}</strong> (range {pooled.ci_low.toFixed(2)} to {pooled.ci_high.toFixed(2)}).{' '}
          {pooled.elasticity < 0 ? describe(pooled.elasticity) : ''}
        </p>
      )}
      {result.engine && <EngineSummary engine={result.engine} />}
      <p className="mt-3 max-w-3xl text-sm text-stone-600">{result.caveat}</p>
    </div>
  )
}

function ForecastTile({ forecast }: { forecast: Forecast }) {
  return (
    <div className="rounded-2xl border border-stone-200 p-5">
      <div className="flex items-center gap-2 text-stone-600">
        <Icon name="trend" className="h-5 w-5" />
        <h3 className="font-semibold text-stone-900">Demand, next 30 days</h3>
      </div>
      {forecast.status === 'ok' ? (
        <>
          <p className="mt-3 font-serif text-4xl tabular-nums">{forecast.units.toLocaleString()} units</p>
          <p className="mt-1 text-sm text-stone-700">
            Likely between {forecast.low.toLocaleString()} and {forecast.high.toLocaleString()}.
          </p>
          <p className="mt-3 text-sm text-stone-600">
            Recent sales average {forecast.recent_weekly_avg.toLocaleString()} units a week, moving by about{' '}
            {forecast.trend_per_week > 0 ? '+' : ''}
            {forecast.trend_per_week} a week. Based on {forecast.weeks_used} weeks of history, with no allowance for holidays or promotions.
          </p>
        </>
      ) : (
        <p className="mt-3 text-sm text-stone-700">{forecast.reason}</p>
      )}
    </div>
  )
}

const FLAG_LABEL: Record<StockFlag, string> = {
  out_of_stock: 'Out of stock',
  low: 'Running low',
  reorder: 'Reorder now',
  overstock: 'Overstocked',
  ok: 'Fine',
  unknown: 'No sales to compare',
}
const FLAG_STYLE: Record<StockFlag, string> = {
  out_of_stock: 'bg-red-50 text-red-800',
  low: 'bg-amber-50 text-amber-900',
  reorder: 'bg-amber-50 text-amber-900',
  overstock: 'bg-blue-50 text-blue-800',
  ok: 'bg-stone-100 text-stone-700',
  unknown: 'bg-stone-100 text-stone-700',
}

function InventoryList({ inventory }: { inventory: InventoryResult }) {
  const attention = inventory.items.filter((i) => i.flag !== 'ok' && i.flag !== 'unknown')
  return (
    <div className="rounded-2xl border border-stone-200 p-5">
      <div className="flex items-center gap-2 text-stone-600">
        <Icon name="box" className="h-5 w-5" />
        <h3 className="font-semibold text-stone-900">Stock warnings</h3>
      </div>
      {attention.length === 0 ? (
        <p className="mt-3 text-sm text-stone-700">Nothing needs attention across {inventory.items.length} products.</p>
      ) : (
        <ul className="mt-3 divide-y divide-stone-100">
          {attention.slice(0, 8).map((i) => (
            <li key={i.product} className="flex items-start justify-between gap-3 py-2.5 text-sm">
              <span>
                <span className="font-semibold text-stone-900">{i.product}</span>
                <span className="block text-stone-600">
                  {i.stock_on_hand.toLocaleString()} on hand
                  {i.days_of_cover !== null ? `, about ${i.days_of_cover} days of sales` : ''}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${FLAG_STYLE[i.flag]}`}>{FLAG_LABEL[i.flag]}</span>
            </li>
          ))}
        </ul>
      )}
      {attention.length > 8 && <p className="mt-2 text-sm text-stone-600">And {attention.length - 8} more.</p>}
      {inventory.sales_matched < inventory.items.length && (
        <p className="mt-3 text-sm text-stone-600">
          Days of sales need a matching sales upload; {inventory.items.length - inventory.sales_matched} products have none.
        </p>
      )}
    </div>
  )
}
