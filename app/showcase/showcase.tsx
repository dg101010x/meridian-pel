'use client'

import Link from 'next/link'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { ReactionBar } from '@/app/dashboard/reaction'
import { DEMO_TRUE_ELASTICITY } from '@/lib/demo'
import { BrandLink, focusRing } from '@/app/_ui/brand'
import { Icon, type IconName } from '@/app/_ui/icons'
import { Reveal } from '@/app/_landing/reveal'
import { explainHistory } from '@/lib/stats/price-history'
import { TRIAL_STEP_PCT, VERDICT_LABEL, verdictFor } from '@/lib/verdict'
import { CertaintyChart, RunsTable, SalesChart, TakingsBand } from './charts'
import { SHOWCASE, type DemoProductName, type Scope } from './content'
import {
  STATUS_LABEL,
  buildSample,
  certaintyCandidates,
  firstDays,
  fmtDate,
  fmtInt,
  fmtMoney,
  fmtNum,
  fmtPct,
  publishedAt,
  tryPrice,
  windowCurve,
  type ProductInfo,
  type Sample,
  type Status,
} from './model'

// Strings the content file does not carry, kept local to the page.
const LOCAL = {
  heroSubtitle:
    'Airlines and hotels tune prices constantly with teams of analysts. A corner shop sets a price once and hopes. Meridian reads the sales a shop already has and works out how its customers react to price, how sure it is, and when the data is too thin to say. Try it below on a sample shop.',
  heroCta: 'Try a price',
  navCta: 'Join the pilot',
  back: 'Back to Meridian',
  glanceTitle: 'The sample at a glance',
  glanceNote: 'Counted live from the sample rows each time this page loads.',
  pipelineTitle: 'How the model thinks',
  pipelineIntro: 'Seven steps, from raw rows to advice. Open any step to see what it means, how it works, and what it found in the sample.',
  foundLabel: 'In the sample',
  tryDisabled: 'The slider is off for this product.',
  costNote: 'Profit needs costs',
  certaintyHint: 'Drag the slider to feed the model more days of sales, in order. Watch the range shrink as price changes pile up.',
  glossaryTitle: 'Words, in plain English',
  glossarySearch: 'Search the glossary',
  ctaTitle: 'Want this on your own sales?',
  ctaBody: 'Meridian is running a small pilot with shops. Sign in with your email and you join the waitlist if you are not on the list yet.',
}

const STATUS_STYLE: Record<Status, { chip: string; card: string; icon: IconName }> = {
  measured: { chip: 'bg-blue-50 text-blue-800', card: 'border-stone-200 bg-white', icon: 'check' },
  uncertain: { chip: 'bg-amber-50 text-amber-900', card: 'border-amber-200 bg-white', icon: 'refresh' },
  insufficient: { chip: 'bg-stone-100 text-stone-700', card: 'border-dashed border-stone-300 bg-stone-50', icon: 'x' },
}

const SCOPE_STYLE: Record<Scope, string> = {
  here: 'bg-blue-50 text-blue-800',
  engine: 'bg-orange-50 text-orange-800',
  background: 'bg-stone-100 text-stone-700',
}

const blurb = (name: string) => SHOWCASE.products[name as DemoProductName] ?? ''

function StatusChip({ status }: { status: Status }) {
  const s = STATUS_STYLE[status]
  return (
    <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${s.chip}`}>
      <Icon name={s.icon} className="h-3.5 w-3.5" strokeWidth={2.2} />
      {STATUS_LABEL[status]}
    </span>
  )
}

function ScopeChip({ scope }: { scope: Scope }) {
  return (
    <span className={`inline-flex w-fit shrink-0 items-center rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${SCOPE_STYLE[scope]}`}>
      {SHOWCASE.scopeLabel[scope]}
    </span>
  )
}

function SectionHead({ id, eyebrow, title, intro, note }: { id: string; eyebrow: string; title: string; intro: string; note?: string }) {
  return (
    <div className="mb-8 max-w-3xl md:mb-10">
      <span className="mb-2 block text-xs font-bold uppercase tracking-widest text-orange-800">{eyebrow}</span>
      <h2 id={id} className="font-serif text-4xl leading-tight text-stone-900 md:text-5xl">
        {title}
      </h2>
      <p className="mt-4 text-lg leading-relaxed text-stone-600">{intro}</p>
      {note && <p className="mt-2 text-sm leading-relaxed text-stone-600">{note}</p>}
    </div>
  )
}

function Section({ id, className = '', children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`scroll-mt-20 px-4 py-14 sm:px-6 md:py-20 ${className}`}>
      <div className="mx-auto max-w-6xl">{children}</div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------
// Header

function Header() {
  const links = [
    ['#try', 'Try a price'],
    ['#pipeline', 'How it thinks'],
    ['#explore', 'Explore'],
    ['#square', 'Full product'],
    ['#glossary', 'Glossary'],
  ]
  return (
    <header className="sticky top-0 z-50 border-b border-stone-200/70 bg-[#FAFAF9]/90 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <BrandLink />
        <nav aria-label="Showcase sections" className="hidden items-center gap-1 lg:flex">
          {links.map(([href, label]) => (
            <a key={href} href={href} className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-stone-600 hover:text-stone-900 ${focusRing}`}>
              {label}
            </a>
          ))}
        </nav>
        <Link
          href="/login"
          className={`flex min-h-11 items-center rounded-full bg-stone-900 px-5 text-sm font-semibold text-white transition hover:bg-stone-800 ${focusRing}`}
        >
          {LOCAL.navCta}
        </Link>
      </div>
    </header>
  )
}

// ---------------------------------------------------------------------------------------------
// 1. Hero and the live counts

function Hero({ s }: { s: Sample }) {
  const g = s.glance
  const stats: { value: string; label: string; sub?: string }[] = [
    { value: fmtInt(g.rows), label: 'rows of sales', sub: SHOWCASE.dataHelp.dataLine(g.rows, g.products, g.days) },
    { value: fmtInt(g.days), label: 'days of history', sub: `${fmtDate(g.first)} to ${fmtDate(g.last)}` },
    { value: fmtInt(g.units), label: 'units sold', sub: `${fmtMoney(g.revenue)} taken in, in the sample's own money` },
    { value: fmtInt(g.distinctPrices), label: 'different prices charged', sub: `across ${g.products} products` },
    { value: fmtInt(g.priceChanges), label: 'price changes found', sub: `${g.changesCounted} lasting, ${g.briefMoves} short promotion moves` },
    { value: fmtInt(g.briefDays), label: 'promotion days', sub: 'not counted as evidence of a price effect' },
    { value: `${g.measured} of ${g.products}`, label: 'products measured', sub: `${g.unmeasurable} get an honest "not enough data"` },
  ]
  return (
    <section aria-labelledby="hero-title" className="relative isolate overflow-hidden bg-stone-50 px-4 pb-16 pt-14 sm:px-6 md:pb-20 md:pt-20">
      <div className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-orange-200/25 blur-[120px]" />
      <div className="mx-auto max-w-6xl">
        <div className="max-w-4xl">
          <p className="rise mb-6 inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-700 shadow-sm">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-orange-600" />
            {SHOWCASE.hero.eyebrow}
          </p>
          <h1 id="hero-title" className="rise font-serif text-5xl leading-[1] text-stone-900 sm:text-6xl md:text-7xl" style={{ animationDelay: '80ms' }}>
            {SHOWCASE.hero.title}
          </h1>
          <p className="rise mt-6 max-w-2xl text-lg leading-relaxed text-stone-600 md:text-xl" style={{ animationDelay: '160ms' }}>
            {LOCAL.heroSubtitle}
          </p>
          <a
            href="#try"
            className={`rise mt-8 inline-flex min-h-12 items-center gap-2 rounded-full bg-stone-900 px-6 font-semibold text-white shadow-lg transition hover:bg-stone-800 ${focusRing}`}
            style={{ animationDelay: '200ms' }}
          >
            {LOCAL.heroCta}
            <Icon name="arrow-right" className="h-4 w-4" strokeWidth={2.2} />
          </a>
        </div>

        <ul role="list" className="rise mt-10 grid gap-3 md:grid-cols-3" style={{ animationDelay: '240ms' }}>
          {SHOWCASE.hero.terms.map((t, i) => (
            <li key={t.term} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <p className="font-mono text-xs text-stone-500">0{i + 1}</p>
              <p className="mt-1 font-semibold text-stone-900">{t.term}</p>
              <p className="mt-1 text-sm leading-relaxed text-stone-600">{t.plain}</p>
            </li>
          ))}
        </ul>

        <div className="rise mt-6 rounded-3xl bg-stone-900 p-5 text-white shadow-xl sm:p-6" style={{ animationDelay: '320ms' }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-bold uppercase tracking-widest text-stone-300">{LOCAL.glanceTitle}</h2>
            <p className="text-xs text-stone-400">{LOCAL.glanceNote}</p>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4 lg:grid-cols-7" data-testid="glance">
            {stats.map((st) => (
              <div key={st.label} className="min-w-0">
                <dt className="sr-only">{st.label}</dt>
                <dd>
                  <span className="block font-mono text-3xl font-medium tracking-tight tabular-nums">{st.value}</span>
                  <span className="mt-0.5 block text-sm font-semibold text-stone-200">{st.label}</span>
                  {st.sub && <span className="mt-0.5 block text-xs leading-snug text-stone-400">{st.sub}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------
// 2. Pipeline

function findings(s: Sample): Record<string, string> {
  const g = s.glance
  const measured = s.products.filter((p) => p.status !== 'insufficient')
  const refused = s.products.filter((p) => p.status === 'insufficient')
  const lines = measured.map((p) => `${p.name} ${fmtNum(p.estimate.elasticity!)}`).join(', ')
  const ranges = measured.map((p) => `${p.name} ${fmtNum(p.estimate.ci_low!)} to ${fmtNum(p.estimate.ci_high!)}`).join('; ')
  const verdicts = s.products.map((p) => `${p.name}: ${verdictFor(p.estimate).headline.toLowerCase()}`).join('; ')
  const small = s.products.reduce((a, p) => a + p.small.length, 0)
  return {
    'Line up the sales': `${SHOWCASE.dataHelp.dataLine(g.rows, g.products, g.days)} ${s.result.zero_unit_rows_skipped} zero-sales days were set aside.`,
    'Find the real price changes': `${g.priceChanges} price moves found. ${g.changesCounted} lasted long enough to count. ${g.briefMoves} were short promotion moves${small ? ` and ${small} were under the size limit` : ''}, so they do not count.`,
    'Measure the reaction': measured.length
      ? `${measured.length} line${measured.length === 1 ? '' : 's'} fitted, each on ${measured.map((p) => p.estimate.n).join(' and ')} days: ${lines}.`
      : 'No product had enough evidence to fit a line.',
    'Check how sure we are': measured.length ? `Likely ranges: ${ranges}.` : 'No ranges to show.',
    'Refuse when the evidence is thin': `${refused.length} of ${g.products} products were refused: ${refused
      .map((p) => `${p.name} (${p.gates.filter((x) => !x.pass).map((x) => `${x.label.toLowerCase()} ${x.have}`).join(', ')})`)
      .join('; ')}.`,
    'Apply guardrails': measured.length
      ? measured
          .map((p) => {
            const v = verdictFor(p.estimate)
            return `${p.name}: range ${p.estimate.ci_high! < -1 ? 'fully below' : p.estimate.ci_low! > -1 ? 'fully above' : 'across'} −1, so "${v.headline.toLowerCase()}"`
          })
          .join('; ') + '.'
      : 'Nothing measured, so every product ends in a test.',
    'Give a recommendation': `${verdicts}.`,
  }
}

function Pipeline({ s }: { s: Sample }) {
  const found = useMemo(() => findings(s), [s])
  const [open, setOpen] = useState<number | null>(0)
  const base = useId()
  return (
    <Section id="pipeline">
      <SectionHead id="pipeline-title" eyebrow="The method" title={LOCAL.pipelineTitle} intro={LOCAL.pipelineIntro} />
      <ol className="relative grid gap-3">
        {SHOWCASE.pipeline.map((step, i) => {
          const isOpen = open === i
          const panel = `${base}-step-${i}`
          return (
            <li key={step.title} className={`rounded-3xl border bg-white transition ${isOpen ? 'border-stone-300 shadow-lg' : 'border-stone-200 shadow-sm'}`}>
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panel}
                  onClick={() => setOpen(isOpen ? null : i)}
                  className={`flex min-h-16 w-full items-center gap-4 rounded-3xl px-4 py-3 text-left sm:px-6 ${focusRing}`}
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-mono text-sm font-semibold ${
                      isOpen ? 'bg-orange-700 text-white' : 'bg-stone-100 text-stone-700'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="flex-1 text-base font-semibold text-stone-900 sm:text-lg">{step.title}</span>
                  <span className="hidden sm:inline-flex">
                    <ScopeChip scope={step.scope} />
                  </span>
                  <Icon name="chevron-down" className={`h-5 w-5 shrink-0 text-stone-500 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} />
                </button>
              </h3>
              <div id={panel} hidden={!isOpen} className="px-4 pb-5 sm:px-6 sm:pl-20">
                <div className="sm:hidden">
                  <ScopeChip scope={step.scope} />
                </div>
                <p className="mt-2 leading-relaxed text-stone-700 sm:mt-0">{step.plain}</p>
                <p className="mt-3 rounded-xl bg-stone-50 px-3 py-2 font-mono text-xs leading-relaxed text-stone-700">{step.technical}</p>
                {found[step.title] && (
                  <p className="mt-3 border-l-2 border-blue-600 pl-3 text-sm leading-relaxed text-stone-800">
                    <span className="mr-1 text-[10px] font-bold uppercase tracking-widest text-blue-800">{LOCAL.foundLabel}</span>
                    {found[step.title]}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// Product picker, shared by Explore and Try a price

function ProductPicker({ s, value, onChange, label }: { s: Sample; value: string; onChange: (name: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {s.products.map((p) => {
        const on = p.name === value
        return (
          <button
            key={p.name}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(p.name)}
            className={`flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition ${focusRing} ${
              on ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-800 hover:border-stone-500'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${p.status === 'measured' ? 'bg-blue-500' : p.status === 'uncertain' ? 'bg-amber-500' : on ? 'bg-stone-400' : 'bg-stone-300'}`}
            />
            {p.name}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// 3. Explore the sample

/** The sample was generated from a known true value, so the estimate can be checked against it. */
export function TruthCheck({ name, lo, hi }: { name: string; lo: number; hi: number }) {
  const truth = DEMO_TRUE_ELASTICITY[name]
  if (truth === undefined) return null
  const inside = truth >= lo && truth <= hi
  return (
    <p className="mt-3 rounded-2xl border border-dashed border-stone-300 p-3 text-sm leading-relaxed text-stone-700">
      <span className="font-semibold text-stone-900">Answer key:</span> this made-up product was generated with a true
      elasticity of <span className="font-mono">{fmtNum(truth, 1)}</span>.{' '}
      {inside ? 'It falls inside the 95% range, so the model found it.' : 'It falls outside the 95% range here.'}
    </p>
  )
}

function EstimateCard({ p }: { p: ProductInfo }) {
  const e = p.estimate
  const v = verdictFor(e)
  const s = STATUS_STYLE[p.status]
  return (
    <div className={`rounded-3xl border p-5 sm:p-6 ${s.card}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusChip status={p.status} />
        <span className="text-xs tabular-nums text-stone-600">{e.n} days with sales</span>
      </div>
      {e.elasticity !== null && e.ci_low !== null && e.ci_high !== null ? (
        <>
          <p className="mt-4 text-xs font-bold uppercase tracking-widest text-stone-500">Price elasticity</p>
          <p className="font-mono text-5xl font-semibold tracking-tight text-stone-900">{fmtNum(e.elasticity)}</p>
          <p className="mt-1 text-sm text-stone-600">
            95% range {fmtNum(e.ci_low)} to {fmtNum(e.ci_high)}
          </p>
          <ReactionBar point={e.elasticity} lo={e.ci_low} hi={e.ci_high} name={p.name} />
          <p className="mt-4 text-sm leading-relaxed text-stone-800">{SHOWCASE.tryPriceHelp.elasticityLine(e.elasticity)}</p>
          <p className="mt-2 text-sm leading-relaxed text-stone-700">{SHOWCASE.howSureHelp.intervalMeaning(e.ci_low, e.ci_high)}</p>
          <TruthCheck name={p.name} lo={e.ci_low} hi={e.ci_high} />
        </>
      ) : (
        <>
          <p className="mt-4 font-serif text-3xl leading-tight text-stone-900">No number, on purpose.</p>
          <p className="mt-2 text-sm leading-relaxed text-stone-700">{p.reason}</p>
        </>
      )}
      <div className="mt-5 rounded-2xl bg-stone-50 p-4">
        <p className="text-[10px] font-bold uppercase tracking-widest text-stone-500">Model&apos;s advice</p>
        <p className="mt-1 font-semibold text-stone-900">{v.headline}</p>
        <p className="mt-1 text-sm leading-relaxed text-stone-700">{p.status === 'insufficient' ? v.step : v.reason}</p>
      </div>
    </div>
  )
}

function Explore({ s, product, setProduct }: { s: Sample; product: ProductInfo; setProduct: (n: string) => void }) {
  const c = SHOWCASE.sections.sample
  return (
    <Section id="explore" className="bg-stone-50">
      <SectionHead id="explore-title" eyebrow="Explore" title={c.title} intro={c.intro} note={c.note} />
      <ProductPicker s={s} value={product.name} onChange={setProduct} label="Pick a product" />
      <div className="mt-6 grid gap-5 lg:grid-cols-12">
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6 lg:col-span-7">
          <h3 className="font-serif text-3xl text-stone-900">{product.name}</h3>
          <p className="mt-1 text-sm leading-relaxed text-stone-600">{blurb(product.name)}</p>
          <p className="mt-3 text-sm text-stone-800">
            {SHOWCASE.dataHelp.priceChangesLine(product.name, product.history.changes.length, product.history.qualifying)}{' '}
            {SHOWCASE.dataHelp.priceRangeLine(product.history.price_min, product.history.price_max)}
          </p>
          <div className="mt-4">
            <SalesChart key={product.name} p={product} />
          </div>
          <details className="group mt-4 rounded-2xl border border-stone-200 p-3">
            <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-semibold text-stone-800 ${focusRing}`}>
              <Icon name="chevron" className="h-4 w-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
              See the price levels as a table
            </summary>
            <div className="mt-2">
              <RunsTable p={product} />
              <p className="mt-2 text-xs text-stone-600">{explainHistory(product.history)}</p>
            </div>
          </details>
        </div>
        <div className="lg:col-span-5">
          <EstimateCard p={product} />
        </div>
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// 4. Try a price

const SLIDER_MIN = -20
const SLIDER_MAX = 20

function Stat({ label, value, range, muted, text }: { label: string; value: string; range?: string; muted?: boolean; text?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${muted ? 'border-dashed border-stone-300 bg-stone-50' : 'border-stone-200 bg-white'}`}>
      <p className="text-[10px] font-bold uppercase tracking-widest text-stone-500">{label}</p>
      <p
        className={`mt-1 ${text ? 'font-serif text-2xl leading-tight' : 'font-mono text-2xl font-semibold tabular-nums sm:text-3xl'} ${muted ? 'text-stone-600' : 'text-stone-900'}`}
      >
        {value}
      </p>
      {range && <p className="mt-0.5 text-xs leading-snug text-stone-600">{range}</p>}
    </div>
  )
}

export function TryPrice({ s, product, setProduct }: { s: Sample; product: ProductInfo; setProduct: (n: string) => void }) {
  const c = SHOWCASE.sections.tryPrice
  const help = SHOWCASE.tryPriceHelp
  const [pct, setPct] = useState(5)
  const sliderId = useId()
  const noteId = useId()
  const trial = tryPrice(product, pct)
  const disabled = trial === null
  const e = product.estimate
  const curve = useMemo(() => {
    const out: { pct: number; low: number; mid: number; high: number }[] = []
    for (let v = SLIDER_MIN; v <= SLIDER_MAX; v++) {
      const t = tryPrice(product, v)
      if (t) out.push({ pct: v, ...t.revenueChange })
    }
    return out
  }, [product])

  const unitsPct = trial && e.elasticity !== null ? (Math.pow(1 + pct / 100, e.elasticity) - 1) * 100 : 0
  const unitsLo = trial && e.ci_low !== null ? (Math.pow(1 + pct / 100, e.ci_low) - 1) * 100 : 0
  const unitsHi = trial && e.ci_high !== null ? (Math.pow(1 + pct / 100, e.ci_high) - 1) * 100 : 0
  const outside = trial && (trial.newPrice < e.price_min - 1e-9 || trial.newPrice > e.price_max + 1e-9)

  return (
    <Section id="try">
      <SectionHead id="try-title" eyebrow="Try it" title={c.title} intro={c.intro} note={c.note} />
      <ProductPicker s={s} value={product.name} onChange={setProduct} label="Product to price" />

      <div className="mt-6 grid gap-5 lg:grid-cols-12">
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor={sliderId} className="font-semibold text-stone-900">
              New price for {product.name}
            </label>
            <span className="font-mono text-sm text-stone-600">today {fmtInt(product.currentPrice)}</span>
          </div>
          <p className={`mt-3 font-mono text-5xl font-semibold tabular-nums ${disabled ? 'text-stone-400' : 'text-stone-900'}`}>
            {disabled ? '—' : fmtInt(trial.newPrice)}
            <span className="ml-3 text-2xl font-medium text-orange-700">{disabled ? '' : fmtPct(pct / 100)}</span>
          </p>
          <input
            id={sliderId}
            type="range"
            min={SLIDER_MIN}
            max={SLIDER_MAX}
            step={1}
            value={pct}
            disabled={disabled}
            aria-describedby={noteId}
            aria-valuetext={disabled ? 'Not available' : `${fmtPct(pct / 100)}, new price ${fmtInt(trial.newPrice)}`}
            onChange={(ev) => setPct(Number(ev.target.value))}
            className={`mt-4 h-11 w-full cursor-pointer accent-orange-700 disabled:cursor-not-allowed disabled:opacity-40 ${focusRing}`}
          />
          <div className="flex justify-between font-mono text-xs text-stone-500" aria-hidden="true">
            <span>{SLIDER_MIN}%</span>
            <span>0</span>
            <span>+{SLIDER_MAX}%</span>
          </div>

          <div id={noteId} className="mt-5" aria-live="polite">
            {disabled ? (
              <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-4" data-testid="try-disabled">
                <p className="text-sm font-semibold text-stone-900">{LOCAL.tryDisabled}</p>
                <p className="mt-1 text-sm leading-relaxed text-stone-700">{help.noEstimate(product.name, product.reason)}</p>
              </div>
            ) : (
              <>
                <p className="text-base leading-relaxed text-stone-900">
                  {help.summary(product.name, pct, unitsPct, trial.revenueChange.mid * 100)}
                </p>
                <p className="mt-1 text-sm text-stone-700">{help.unitsRange(unitsLo, unitsHi)}</p>
                {outside && (
                  <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    {help.outsideHistory(trial.newPrice, e.price_min, e.price_max)}
                  </p>
                )}
              </>
            )}
          </div>

          {!disabled && (
            <div className="mt-6">
              <TakingsBand points={curve} pct={pct} />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 lg:col-span-5">
          <Stat
            label="Units, next 30 days"
            value={disabled ? '—' : `~${fmtInt(trial.units.mid)}`}
            range={disabled ? 'No measured answer' : `likely ${fmtInt(trial.units.low)} to ${fmtInt(trial.units.high)}`}
            muted={disabled}
          />
          <Stat
            label="Money taken in, next 30 days"
            value={disabled ? '—' : `~${fmtInt(trial.revenue.mid)}`}
            range={disabled ? 'No measured answer' : `likely ${fmtInt(trial.revenue.low)} to ${fmtInt(trial.revenue.high)}`}
            muted={disabled}
          />
          {s.glance.hasCost ? null : (
            <Stat label="Profit" value={LOCAL.costNote} range={help.revenueNotProfit} muted text />
          )}
          {!disabled && trial.baselineUnits && product.forecast.status === 'ok' && (
            <p className="rounded-2xl border border-stone-200 bg-white p-4 text-xs leading-relaxed text-stone-700">
              Starting point, at today&apos;s price:{' '}
              {SHOWCASE.howSureHelp.forecastLine(product.name, product.forecast.units, product.forecast.low, product.forecast.high, product.forecast.horizon_days)}{' '}
              The ranges above combine that forecast range with the elasticity range, so they are wide on purpose.
            </p>
          )}
          <p className="text-xs leading-relaxed text-stone-600">{help.breakEven}</p>
          <p className="text-xs leading-relaxed text-stone-600">{help.caution}</p>
        </div>
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// 5. How sure is the model?

function HowSure({ s }: { s: Sample }) {
  const c = SHOWCASE.sections.howSure
  const candidates = useMemo(() => certaintyCandidates(s), [s])
  const [name, setName] = useState(() => (candidates.find((p) => p.status === 'measured') ?? candidates[0])?.name ?? '')
  const total = s.dates.length
  const [days, setDays] = useState(Math.min(total, 60))
  const sliderId = useId()
  const product = candidates.find((p) => p.name === name)
  const curve = useMemo(() => (product ? windowCurve(s.rows, s.dates, product.name) : []), [s, product])
  // The estimator re-run live on the first N days of the whole sample, every time the slider moves.
  const live = useMemo(() => (product ? publishedAt(s.rows, s.dates, days, product.name) : null), [s, days, product])
  const rowsUsed = useMemo(() => firstDays(s.rows, s.dates, days).length, [s, days])
  if (!product || curve.length === 0) return null

  const minDays = curve[0].days
  const changeDays = product.regular.map((ch) => s.dates.indexOf(ch.on) + 1).filter((d) => d > 0)
  const published = live && live.status !== 'insufficient' && live.elasticity !== null && live.ci_low !== null && live.ci_high !== null
  const full = product.estimate
  const firstPublished = curve.find((w) => w.published && w.published.status !== 'insufficient')
  const help = SHOWCASE.howSureHelp

  return (
    <Section id="sure" className="bg-stone-50">
      <SectionHead id="sure-title" eyebrow="Uncertainty" title={c.title} intro={c.intro} note={c.note} />
      <div role="radiogroup" aria-label="Product for the certainty chart" className="flex flex-wrap gap-2">
        {candidates.map((p) => (
          <button
            key={p.name}
            type="button"
            role="radio"
            aria-checked={p.name === name}
            onClick={() => setName(p.name)}
            className={`flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold transition ${focusRing} ${
              p.name === name ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-800 hover:border-stone-500'
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-12">
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6 lg:col-span-7">
          <p className="text-sm leading-relaxed text-stone-700">{LOCAL.certaintyHint}</p>
          <div className="mt-4">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor={sliderId} className="font-semibold text-stone-900">
                Days of sales the model sees
              </label>
              <span className="font-mono text-sm tabular-nums text-stone-700">
                {days} of {total}
              </span>
            </div>
            <input
              id={sliderId}
              type="range"
              min={minDays}
              max={total}
              step={1}
              value={days}
              aria-valuetext={`${days} days, up to ${fmtDate(s.dates[days - 1])}`}
              onChange={(ev) => setDays(Number(ev.target.value))}
              className={`mt-2 h-11 w-full cursor-pointer accent-orange-700 ${focusRing}`}
            />
            <p className="text-xs text-stone-600">
              Up to {fmtDate(s.dates[days - 1])}: {fmtInt(rowsUsed)} rows, re-run live through the estimator.
            </p>
          </div>
          <div className="mt-6">
            <CertaintyChart curve={curve} days={days} changeDays={changeDays} name={product.name} />
          </div>
        </div>

        <div className="flex flex-col gap-3 lg:col-span-5" aria-live="polite">
          <div className={`rounded-3xl border p-5 sm:p-6 ${published ? 'border-stone-200 bg-white' : 'border-dashed border-stone-300 bg-white'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-widest text-stone-500">After {days} days</p>
              {live && <StatusChip status={live.status === 'estimated' ? 'measured' : live.status} />}
            </div>
            {published ? (
              <>
                <p className="mt-3 font-mono text-4xl font-semibold text-stone-900">{fmtNum(live.elasticity!)}</p>
                <p className="mt-1 text-sm text-stone-700">{help.intervalLine(product.name, live.elasticity!, live.ci_low!, live.ci_high!)}</p>
                <ReactionBar point={live.elasticity!} lo={live.ci_low!} hi={live.ci_high!} name={product.name} />
                <p className="mt-2 text-sm text-stone-700">{help.intervalMeaning(live.ci_low!, live.ci_high!)}</p>
              </>
            ) : (
              <>
                <p className="mt-3 font-serif text-3xl leading-tight text-stone-900">No answer yet</p>
                <p className="mt-2 text-sm leading-relaxed text-stone-700">{live?.note ?? 'No sales yet in this window.'}</p>
              </>
            )}
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-stone-100 pt-4 text-sm">
              <div>
                <dt className="text-xs text-stone-500">Lasting price changes seen</dt>
                <dd className="font-mono text-xl font-semibold text-stone-900">{live?.changes_counted ?? 0}</dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">Different prices seen</dt>
                <dd className="font-mono text-xl font-semibold text-stone-900">{live?.distinct_prices ?? 0}</dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">Width of the range</dt>
                <dd className="font-mono text-xl font-semibold text-stone-900">{published ? fmtNum(live.ci_high! - live.ci_low!) : '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">With all {total} days</dt>
                <dd className="font-mono text-xl font-semibold text-stone-900">
                  {full.ci_low !== null && full.ci_high !== null ? fmtNum(full.ci_high - full.ci_low) : '—'}
                </dd>
              </div>
            </dl>
          </div>
          <p className="text-xs leading-relaxed text-stone-600">
            {firstPublished
              ? `For ${product.name}, the model first publishes a number at ${firstPublished.days} days. Before that, the grey band is the raw line it refuses to show: it is wider and it swings around.`
              : `For ${product.name}, the model never publishes a number in this sample. The grey band is the raw line it refuses to show.`}
          </p>
        </div>
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// 6. Why some products get no answer

function NoAnswer({ s }: { s: Sample }) {
  const c = SHOWCASE.sections.noAnswer
  const refused = s.products.filter((p) => p.status === 'insufficient')
  if (refused.length === 0) return null
  return (
    <Section id="no-answer">
      <SectionHead id="no-answer-title" eyebrow="Honesty" title={c.title} intro={c.intro} note={c.note} />
      <ul role="list" className="grid gap-4 md:grid-cols-2">
        {refused.map((p) => (
          <li key={p.name} className="flex flex-col rounded-3xl border border-dashed border-stone-300 bg-stone-50 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold text-stone-900">{p.name}</h3>
              <StatusChip status={p.status} />
            </div>
            <p className="mt-2 text-sm leading-relaxed text-stone-700">{blurb(p.name)}</p>
            <table className="mt-4 w-full text-sm">
              <caption className="sr-only">Checks for {p.name}</caption>
              <thead className="text-left text-[10px] uppercase tracking-widest text-stone-500">
                <tr>
                  <th scope="col" className="pb-1 font-bold">Check</th>
                  <th scope="col" className="pb-1 text-right font-bold">Has</th>
                  <th scope="col" className="pb-1 text-right font-bold">Needs</th>
                  <th scope="col" className="pb-1 pl-3 text-right font-bold">
                    <span className="sr-only">Result</span>
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {p.gates.map((g) => (
                  <tr key={g.label} className="border-t border-stone-200">
                    <th scope="row" className="py-2 text-left font-normal text-stone-700">{g.label}</th>
                    <td className="py-2 text-right font-mono text-stone-900">{g.have}</td>
                    <td className="py-2 text-right font-mono text-stone-500">{g.need}</td>
                    <td className="py-2 pl-3 text-right">
                      <span className={`inline-flex items-center gap-1 text-xs font-bold ${g.pass ? 'text-blue-800' : 'text-stone-600'}`}>
                        <Icon name={g.pass ? 'check' : 'x'} className="h-3.5 w-3.5" strokeWidth={2.4} />
                        {g.pass ? 'Pass' : 'Short'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-sm leading-relaxed text-stone-800">{p.reason}</p>
            {p.history.changes.length > 0 && <p className="mt-2 text-xs leading-relaxed text-stone-600">{explainHistory(p.history)}</p>}
            <p className="mt-auto pt-4 text-xs font-semibold text-stone-700">Model&apos;s advice: {VERDICT_LABEL.test.toLowerCase()}.</p>
          </li>
        ))}
      </ul>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// 7. Glossary

function Glossary() {
  const [q, setQ] = useState('')
  const searchId = useId()
  const needle = q.trim().toLowerCase()
  const items = SHOWCASE.glossary.filter((g) => !needle || `${g.term} ${g.plain} ${g.example}`.toLowerCase().includes(needle))
  return (
    <Section id="glossary" className="bg-stone-50">
      <SectionHead
        id="glossary-title"
        eyebrow="Glossary"
        title={LOCAL.glossaryTitle}
        intro="Every term on this page, with what it means and where it shows up in the sample. The label says whether it runs here or only in the full engine."
      />
      <label htmlFor={searchId} className="text-sm font-semibold text-stone-900">
        {LOCAL.glossarySearch}
      </label>
      <input
        id={searchId}
        type="search"
        value={q}
        onChange={(ev) => setQ(ev.target.value)}
        placeholder="Try: range, promotion, forecast"
        className="mt-2 block min-h-12 w-full max-w-md rounded-2xl border border-stone-300 bg-white px-4 text-base text-stone-900 placeholder:text-stone-400 focus-visible:border-stone-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
      />
      <p className="mt-2 text-xs text-stone-600" aria-live="polite">
        {items.length} of {SHOWCASE.glossary.length} terms
      </p>
      <ul role="list" className="mt-4 grid items-start gap-3 md:grid-cols-2">
        {items.map((g) => (
          <li key={g.term}>
            <details className="group rounded-2xl border border-stone-200 bg-white p-4 open:shadow-md">
              <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-lg ${focusRing}`}>
                <Icon name="plus" className="h-4 w-4 shrink-0 text-orange-700 transition-transform group-open:rotate-45 motion-reduce:transition-none" />
                <span className="flex flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <span className="font-semibold text-stone-900">{g.term}</span>
                  <ScopeChip scope={g.scope} />
                </span>
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-stone-700">{g.plain}</p>
              <p className="mt-2 rounded-xl bg-stone-50 p-3 text-sm leading-relaxed text-stone-700">
                <span className="mr-1 text-[10px] font-bold uppercase tracking-widest text-stone-500">Example</span>
                {g.example}
              </p>
            </details>
          </li>
        ))}
      </ul>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// The full product: Meridian inside the shop's own point-of-sale system

const SQUARE = {
  eyebrow: 'The full product',
  title: "In a real shop, Meridian lives inside the register",
  intro:
    'This page runs on a made-up shop. The full product plugs into the point-of-sale system the shop already uses, starting with Square, so the owner never touches a spreadsheet.',
  steps: [
    { icon: 'store', title: 'Connect in one tap', plain: 'The owner signs in with Square and approves access. Nothing to install at the counter, nothing to export.' },
    { icon: 'refresh', title: 'Sales flow in on their own', plain: 'Every sale rung up at the till arrives item by item and becomes one row per product per day. Discounts are flagged, so a sale does not look like a price change.' },
    { icon: 'sparkle', title: 'Price ideas, with the evidence', plain: 'The full engine reads the shop’s own customers and suggests raise, hold or test, each with a likely range and how sure it is.' },
    { icon: 'check', title: 'Approve, and the till updates', plain: 'One tap writes the new price into the Square catalog, so the register charges it on the next sale. Nothing changes without the owner, and every change is logged.' },
  ] as { icon: IconName; title: string; plain: string }[],
  better: [
    ['Real customers, not a sample', 'Ideas come from the shop’s own sales in its own neighbourhood, not a made-up dataset.'],
    ['Always up to date', 'New sales keep arriving, so the model sharpens as the shop keeps trading.'],
    ['From idea to price tag in one step', 'The approved price lands on the register directly, with no retyping.'],
    ['The owner stays in charge', 'Meridian suggests, the owner decides, and any price can be changed back in Square.'],
  ],
  footnote: 'Square first. Other point-of-sale systems are planned.',
}

function SquareProduct({ s }: { s: Sample }) {
  // Illustrate with a product the model would actually advise raising, by the step it would suggest.
  const p = s.products.find((x) => x.status === 'measured' && verdictFor(x.estimate).kind === 'try_rise')
  const from = p ? p.currentPrice : 0
  const to = p ? Math.round(from * (1 + TRIAL_STEP_PCT / 100)) : 0
  return (
    <Section id="square">
      <SectionHead id="square-title" eyebrow={SQUARE.eyebrow} title={SQUARE.title} intro={SQUARE.intro} />
      <ol role="list" className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {SQUARE.steps.map((st, i) => (
          <li key={st.title} className="relative rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-50 text-orange-700">
                <Icon name={st.icon} className="h-5 w-5" />
              </span>
              <span className="font-mono text-xs text-stone-500">0{i + 1}</span>
            </div>
            <p className="mt-4 font-semibold text-stone-900">{st.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-stone-600">{st.plain}</p>
          </li>
        ))}
      </ol>

      <div className="mt-6 grid gap-5 lg:grid-cols-12">
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6 lg:col-span-7">
          <h3 className="font-serif text-2xl text-stone-900">Why the full product does more than this page</h3>
          <ul role="list" className="mt-4 grid gap-4 sm:grid-cols-2">
            {SQUARE.better.map(([t, d]) => (
              <li key={t} className="flex gap-3">
                <Icon name="check" className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
                <div>
                  <p className="font-semibold text-stone-900">{t}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-stone-600">{d}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-5 text-sm text-stone-500">{SQUARE.footnote}</p>
        </div>

        {p && (
          <figure className="lg:col-span-5" aria-label="Example of an approval card in the full product">
            <div className="rounded-3xl bg-stone-900 p-5 text-white shadow-xl sm:p-6">
              <p className="text-[11px] font-bold uppercase tracking-widest text-stone-400">Today&apos;s price idea · example</p>
              <p className="mt-3 font-semibold">{p.name}</p>
              <p className="mt-1 font-mono text-4xl tabular-nums">
                {fmtInt(from)} <span className="text-stone-500">→</span> <span className="text-orange-300">{fmtInt(to)}</span>
              </p>
              <p className="mt-3 text-sm leading-relaxed text-stone-300">
                {VERDICT_LABEL.try_rise}. The model shows its likely effect on sales and money taken in, with a range, before the owner decides.
              </p>
              <div className="mt-5 flex gap-3" aria-hidden="true">
                <span className="inline-flex min-h-11 items-center rounded-full bg-white px-5 text-sm font-semibold text-stone-900">Approve in Square</span>
                <span className="inline-flex min-h-11 items-center rounded-full border border-stone-600 px-5 text-sm font-semibold text-stone-200">Skip</span>
              </div>
            </div>
            <figcaption className="mt-2 text-xs text-stone-500">An illustration of the owner&apos;s approval step, using the sample shop&apos;s numbers.</figcaption>
          </figure>
        )}
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------
// 8. The full engine, and the call to action

function FullEngine() {
  const c = SHOWCASE.sections.fullEngine
  return (
    <Section id="engine">
      <SectionHead id="engine-title" eyebrow="Beyond this page" title={c.title} intro={c.intro} />
      <div className="rounded-3xl border border-orange-200 bg-white p-5 shadow-sm sm:p-8">
        <p className="inline-flex items-center gap-2 rounded bg-orange-50 px-2 py-1 text-[10px] font-bold uppercase tracking-widest text-orange-800">
          <Icon name="lock" className="h-3.5 w-3.5" />
          {SHOWCASE.scopeLabel.engine}
        </p>
        {c.note && <p className="mt-3 text-sm text-stone-700">{c.note}</p>}
        {c.points && (
          <ul role="list" className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {c.points.map((pt) => (
              <li key={pt.title} className="flex gap-3">
                <Icon name="sparkle" className="mt-0.5 h-5 w-5 shrink-0 text-orange-700" />
                <div>
                  <p className="font-semibold text-stone-900">{pt.title}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-stone-600">{pt.plain}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Reveal className="relative mt-10 overflow-hidden rounded-[2.5rem] bg-stone-900 px-6 py-14 text-center md:py-20">
        <div className="pointer-events-none absolute left-1/2 top-[-100px] h-[360px] w-[560px] -translate-x-1/2 rounded-full bg-orange-600/30 blur-[100px]" />
        <div className="relative z-10">
          <h2 className="font-serif text-4xl italic text-white md:text-6xl">{LOCAL.ctaTitle}</h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-stone-300">{LOCAL.ctaBody}</p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link
              href="/login"
              className="group flex min-h-14 items-center justify-center gap-2 rounded-full bg-white px-8 font-bold text-stone-900 shadow-lg transition hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {LOCAL.navCta}
              <Icon name="arrow-right" className="h-4 w-4 transition-transform group-hover:translate-x-1" strokeWidth={2.2} />
            </Link>
            <Link
              href="/"
              className="flex min-h-14 items-center justify-center gap-2 rounded-full border border-stone-600 px-8 font-medium text-white transition hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <Icon name="arrow-left" className="h-4 w-4" strokeWidth={2.2} />
              {LOCAL.back}
            </Link>
          </div>
        </div>
      </Reveal>
    </Section>
  )
}

// ---------------------------------------------------------------------------------------------

export function Showcase() {
  const sample = useMemo(() => buildSample(), [])
  const [name, setName] = useState(() => sample.products.find((p) => p.status === 'measured')?.name ?? sample.products[0]?.name ?? '')
  const product = sample.products.find((p) => p.name === name) ?? sample.products[0]

  return (
    <div className="flex flex-1 flex-col overflow-x-clip bg-[#FAFAF9] text-stone-900">
      <Header />
      <main>
        <Hero s={sample} />
        {product && <TryPrice s={sample} product={product} setProduct={setName} />}
        <Pipeline s={sample} />
        {product && <Explore s={sample} product={product} setProduct={setName} />}
        {product && <SquareProduct s={sample} />}
        <HowSure s={sample} />
        <NoAnswer s={sample} />
        <Glossary />
        <FullEngine />
      </main>
      <footer className="border-t border-stone-200 bg-white px-4 py-10 text-sm text-stone-600 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <BrandLink />
          <p className="max-w-2xl" data-testid="disclaimer">
            {SHOWCASE.disclaimer} Every number above is computed in your browser from that sample; nothing is sent anywhere.
          </p>
        </div>
      </footer>
    </div>
  )
}
