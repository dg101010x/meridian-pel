'use client'

import { useEffect, useState } from 'react'
import type { IntakeReport } from '@/lib/data/intake'
import { supabase } from '@/lib/supabase'

type UploadRow = {
  id: string
  kind: 'sales' | 'inventory'
  filename: string | null
  status: 'pending' | 'processing' | 'ready' | 'failed'
  status_reason: string | null
  report: Partial<IntakeReport> | null
  created_at: string
}

const KIND_LABEL = { sales: 'Sales history', inventory: 'Stock levels' } as const
const STATUS_LABEL = { pending: 'Waiting', processing: 'Working', ready: 'Done', failed: 'Failed' } as const

/** Short summary from the stored report, only when the report has the counts. */
export function reportCounts(report: Partial<IntakeReport> | null): string {
  if (!report || typeof report.rows_kept !== 'number') return ''
  const parts = [`${report.rows_kept.toLocaleString()} rows kept`]
  if (typeof report.products === 'number') parts.push(`${report.products.toLocaleString()} products`)
  if (typeof report.rows_rejected === 'number' && report.rows_rejected > 0) parts.push(`${report.rows_rejected.toLocaleString()} skipped`)
  return parts.join(', ')
}

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** The last 20 uploads for this business, newest first, read under the signed-in user's row-level security. */
export function UploadHistory({ businessId, refreshKey }: { businessId: string; refreshKey: unknown }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: UploadRow[] }>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    supabase
      .from('data_uploads')
      .select('id,kind,filename,status,status_reason,report,created_at')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data, error }) => {
        if (cancelled) return
        setState(error ? { status: 'error' } : { status: 'ready', rows: (data ?? []) as UploadRow[] })
      })
    return () => {
      cancelled = true
    }
  }, [businessId, refreshKey])

  return (
    <section aria-labelledby="history-heading" className="mt-10">
      <h2 id="history-heading" className="font-serif text-2xl">
        Upload history
      </h2>
      {state.status === 'loading' && <p className="mt-3 text-sm text-stone-600">Reading your uploads</p>}
      {state.status === 'error' && (
        <p role="alert" className="mt-3 text-sm text-red-800">
          The upload history did not load. Refresh the page to try again.
        </p>
      )}
      {state.status === 'ready' && state.rows.length === 0 && (
        <p className="mt-3 rounded-2xl border border-stone-200 bg-white p-5 text-sm text-stone-700">Nothing uploaded yet. Your files will be listed here.</p>
      )}
      {state.status === 'ready' && state.rows.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-2xl border border-stone-200 bg-white">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">Your most recent uploads, newest first</caption>
            <thead className="border-b border-stone-200 text-xs uppercase tracking-wider text-stone-600">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">When</th>
                <th scope="col" className="px-4 py-3 font-medium">Kind</th>
                <th scope="col" className="px-4 py-3 font-medium">File</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-4 py-3 font-medium">What we read</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {state.rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-3 text-stone-700">{when(r.created_at)}</td>
                  <td className="px-4 py-3 text-stone-900">{KIND_LABEL[r.kind] ?? r.kind}</td>
                  <td className="max-w-[14rem] break-words px-4 py-3 text-stone-700">{r.filename ?? 'Unnamed file'}</td>
                  <td className="px-4 py-3">
                    <span className={r.status === 'failed' ? 'font-semibold text-red-800' : 'text-stone-900'}>{STATUS_LABEL[r.status] ?? r.status}</span>
                    {r.status === 'failed' && r.status_reason && <span className="mt-0.5 block text-xs text-stone-600">{r.status_reason}</span>}
                  </td>
                  <td className="px-4 py-3 text-stone-700">{reportCounts(r.report) || 'Not available'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
