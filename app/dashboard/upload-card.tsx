'use client'

import { useId, useRef, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon, type IconName } from '@/app/_ui/icons'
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
import { supabase } from '@/lib/supabase'

type UploadState =
  | { step: 'idle' }
  | { step: 'mapping'; filename: string; table: Table; mapping: Record<string, number | null> }
  | { step: 'sending'; filename: string }
  | { step: 'error'; message: string }

export function UploadCard({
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

export function ReportSummary({ report }: { report: IntakeReport }) {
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
