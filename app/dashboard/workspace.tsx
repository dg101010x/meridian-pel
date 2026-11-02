'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon, type IconName } from '@/app/_ui/icons'
import { modelLabel } from '@/lib/ai/labels'
import type { Business, Insight } from '@/lib/business'
import {
  FIELDS,
  MAX_ROWS,
  guessMapping,
  missingRequired,
  normalizeInventory,
  normalizeSales,
  parseCsv,
  type IntakeReport,
  type Kind,
  type Table,
} from '@/lib/data/intake'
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

type Measured = { results: DataResults; insight: Insight | null; reports: Partial<Record<Kind, IntakeReport>> }

const EMPTY: Measured = { results: { elasticity: null, forecast: null, inventory: null }, insight: null, reports: {} }

export function Workspace({ business, guidance }: { business: Business; guidance: ReactNode }) {
  const [measured, setMeasured] = useState<Measured>(EMPTY)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const latest = async <T,>(table: string, filter: Record<string, string>, column = '*') => {
        let q = supabase.from(table).select(column).eq('business_id', business.id)
        for (const [k, v] of Object.entries(filter)) q = q.eq(k, v)
        const { data } = await q.order('created_at', { ascending: false }).limit(1)
        return (data?.[0] as T | undefined) ?? null
      }
      const [elasticity, forecast, inventory, insight, salesUp, stockUp] = await Promise.all([
        latest<{ payload: ElasticityResult }>('computed_results', { kind: 'elasticity' }),
        latest<{ payload: Forecast }>('computed_results', { kind: 'forecast' }),
        latest<{ payload: InventoryResult }>('computed_results', { kind: 'inventory' }),
        latest<Insight>('ai_insights', { scope: 'data' }),
        latest<{ report: IntakeReport }>('data_uploads', { kind: 'sales' }),
        latest<{ report: IntakeReport }>('data_uploads', { kind: 'inventory' }),
      ])
      if (cancelled) return
      setMeasured({
        results: { elasticity: elasticity?.payload ?? null, forecast: forecast?.payload ?? null, inventory: inventory?.payload ?? null },
        insight,
        reports: { ...(salesUp ? { sales: salesUp.report } : {}), ...(stockUp ? { inventory: stockUp.report } : {}) },
      })
      setLoaded(true)
    })()
    return () => {
      cancelled = true
    }
  }, [business.id])

  const onUploaded = useCallback((kind: Kind, report: IntakeReport, results: DataResults, insight: Insight) => {
    setMeasured((m) => ({ results, insight, reports: { ...m.reports, [kind]: report } }))
  }, [])

  const has = Boolean(measured.results.elasticity || measured.results.inventory)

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
        <aside aria-labelledby="add-data-heading" className="space-y-4">
          <h2 id="add-data-heading" className="font-serif text-3xl">
            Add your data
          </h2>
          <UploadCard
            business={business}
            kind="sales"
            icon="curve"
            title="Sales history"
            body="A file with product, date, price and units sold. Each product then gets a measured price elasticity and a demand forecast."
            report={measured.reports.sales}
            onUploaded={onUploaded}
          />
          <UploadCard
            business={business}
            kind="inventory"
            icon="box"
            title="Stock levels"
            body="Product, date and units on hand. This adds warnings for items about to run out or sitting too long."
            report={measured.reports.inventory}
            onUploaded={onUploaded}
          />
        </aside>
      </div>
      <MeasuredNumbers measured={measured} has={has} loaded={loaded} loadHistory={loadHistory} ask={ask} demo={demo} onDemo={setShowDemo} />
    </>
  )
}

type UploadState =
  | { step: 'idle' }
  | { step: 'mapping'; filename: string; table: Table; mapping: Record<string, number | null> }
  | { step: 'sending'; filename: string }
  | { step: 'error'; message: string }

function UploadCard({
  business,
  kind,
  icon,
  title,
  body,
  report,
  onUploaded,
}: {
  business: Business
  kind: Kind
  icon: IconName
  title: string
  body: string
  report?: IntakeReport
  onUploaded: (kind: Kind, report: IntakeReport, results: DataResults, insight: Insight) => void
}) {
  const [state, setState] = useState<UploadState>({ step: 'idle' })
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  async function pick(file: File | undefined) {
    if (!file) return
    if (file.size > 12_000_000) return setState({ step: 'error', message: 'That file is over 12 MB. Split it by date range.' })
    try {
      const table = parseCsv(await file.text())
      if (table.headers.length < 2 || table.rows.length === 0) {
        return setState({ step: 'error', message: 'That does not look like a CSV with a header row and data. Export it as CSV and try again.' })
      }
      setState({ step: 'mapping', filename: file.name, table, mapping: guessMapping(kind, table.headers) })
    } catch {
      setState({ step: 'error', message: 'Could not read that file.' })
    }
  }

  async function send() {
    if (state.step !== 'mapping') return
    const { table, mapping, filename } = state
    const { rows, report: made } = kind === 'sales' ? normalizeSales(table, mapping) : normalizeInventory(table, mapping)
    if (rows.length === 0) {
      const why = made.rejections[0]?.reason
      return setState({ step: 'error', message: `No usable rows. ${why ? `Most common problem: ${why}.` : ''}` })
    }
    if (rows.length > MAX_ROWS) {
      return setState({ step: 'error', message: `That file has ${rows.length.toLocaleString()} product-days after merging; the limit is ${MAX_ROWS.toLocaleString()}. Split it by date range.` })
    }
    setState({ step: 'sending', filename })
    const { data } = await supabase.auth.getSession()
    if (!data.session) return setState({ step: 'error', message: 'Your session ended. Sign in again.' })
    try {
      const res = await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ businessId: business.id, kind, filename, report: made, rows }),
      })
      const json = (await res.json().catch(() => ({}))) as { results?: DataResults; insight?: Insight; error?: string }
      if (!res.ok || !json.results || !json.insight) throw new Error(json.error ?? 'The upload failed.')
      onUploaded(kind, made, json.results, json.insight)
      setState({ step: 'idle' })
    } catch (err) {
      setState({ step: 'error', message: (err as Error).message })
    }
  }

  const specs = FIELDS[kind]
  const missing = state.step === 'mapping' ? missingRequired(kind, state.mapping) : []

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-6">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-stone-100 text-stone-700">
          <Icon name={icon} className="h-5 w-5" />
        </span>
        <h3 className="text-lg font-bold">{title}</h3>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-stone-600">{body}</p>

      {report && state.step === 'idle' && <ReportSummary report={report} />}

      {(state.step === 'idle' || state.step === 'error') && (
        <div className="mt-4">
          <input
            ref={input}
            id={id}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              void pick(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => input.current?.click()}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 px-4 text-sm font-semibold text-stone-800 hover:border-stone-500 ${focusRing}`}
          >
            <Icon name="upload" className="h-4 w-4" />
            {report ? 'Replace with a new CSV' : 'Choose a CSV file'}
          </button>
          {report && <p className="mt-2 text-xs text-stone-500">A new file replaces the old one.</p>}
        </div>
      )}

      {state.step === 'error' && (
        <p role="alert" className="mt-3 text-sm text-red-800">
          {state.message}
        </p>
      )}

      {state.step === 'mapping' && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-stone-800">
            {state.filename}: {state.table.rows.length.toLocaleString()} rows
          </p>
          <p className="mt-1 text-sm text-stone-600">Check that each item matches the right column in your file.</p>
          <div className="mt-3 space-y-3">
            {specs.map((spec) => (
              <label key={spec.key} className="block text-sm">
                <span className="font-medium text-stone-800">
                  {spec.label}
                  {!spec.required && <span className="font-normal text-stone-500"> (optional)</span>}
                </span>
                <select
                  value={state.mapping[spec.key] ?? ''}
                  onChange={(e) => {
                    const v = e.target.value === '' ? null : Number(e.target.value)
                    setState({ ...state, mapping: { ...state.mapping, [spec.key]: v } })
                  }}
                  className={`mt-1 block min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 ${focusRing}`}
                >
                  <option value="">{spec.required ? 'Choose a column' : 'None'}</option>
                  {state.table.headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {missing.length > 0 && (
            <p role="status" className="mt-3 text-sm text-stone-700">
              Still needed: {missing.join(', ')}.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={missing.length > 0}
              onClick={send}
              className={`min-h-11 rounded-full bg-stone-900 px-5 text-sm font-semibold text-white disabled:opacity-40 ${focusRing}`}
            >
              Measure my {kind === 'sales' ? 'sales' : 'stock'}
            </button>
            <button
              type="button"
              onClick={() => setState({ step: 'idle' })}
              className={`min-h-11 rounded-full px-4 text-sm font-semibold text-stone-700 hover:bg-stone-100 ${focusRing}`}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {state.step === 'sending' && (
        <p aria-live="polite" className="mt-4 text-sm text-stone-700">
          Measuring {state.filename}. This can take a few seconds.
        </p>
      )}
    </div>
  )
}

function ReportSummary({ report }: { report: IntakeReport }) {
  return (
    <div className="mt-4 rounded-xl bg-stone-50 p-4 text-sm text-stone-700">
      <p>
        <span className="font-semibold">{report.rows_kept.toLocaleString()}</span> rows kept across{' '}
        <span className="font-semibold">{report.products.toLocaleString()}</span> products
        {report.date_from && report.date_to ? `, ${report.date_from} to ${report.date_to}` : ''}.
      </p>
      {report.duplicates_merged > 0 && <p className="mt-1">{report.duplicates_merged} repeat product-days were merged.</p>}
      {report.rows_rejected > 0 && (
        <details className="mt-2">
          <summary className={`cursor-pointer font-semibold ${focusRing}`}>{report.rows_rejected} rows skipped</summary>
          <ul className="mt-1 list-disc pl-5">
            {report.rejections.map((r) => (
              <li key={r.reason}>
                {r.count} {r.reason}
                {r.example_row > 1 ? ` (first at row ${r.example_row})` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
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
