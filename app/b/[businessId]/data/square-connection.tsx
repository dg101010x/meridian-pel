'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import type { Business, Insight } from '@/lib/business'
import type { IntakeReport, Kind } from '@/lib/data/intake'
import type { DataResults } from '@/lib/insights/data'
import { supabase } from '@/lib/supabase'

type Row = { id: string; provider: string; status: 'active' | 'revoked' | 'error'; last_synced_at: string | null; last_error: string | null }
type OnUploaded = (kind: Kind, report: IntakeReport, results: DataResults, insight: Insight) => void

const AUTO_SYNC_AFTER_MS = 24 * 3600 * 1000 // at most once a day on visit; "Sync now" any time

const button = `inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 px-4 text-sm font-semibold text-stone-800 hover:border-stone-500 disabled:opacity-50 ${focusRing}`

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

async function call(path: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) return { ok: false, data: { error: 'Your session ended. Sign in again.' } }
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify(body),
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: res.ok, data: json }
}

/** The Square card on the Data page. Null until we know Square is set up, so the page shows the "soon" card instead. */
export function SquareConnection({ business, onUploaded, onUnavailable }: { business: Business; onUploaded: OnUploaded; onUnavailable: () => void }) {
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [row, setRow] = useState<Row | null>(null)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState<null | 'connect' | 'sync' | 'disconnect'>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const autoRan = useRef(false)

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('pos_connections')
      .select('id,provider,status,last_synced_at,last_error')
      .eq('business_id', business.id)
      .eq('provider', 'square')
      .maybeSingle<Row>()
    setRow(data ?? null)
    return data ?? null
  }, [business.id])

  const sync = useCallback(async () => {
    setBusy('sync')
    setMessage({ text: 'Reading your sales from Square', error: false })
    const { ok, data } = await call('/api/connect/square/sync', { businessId: business.id })
    setBusy(null)
    setMessage({ text: String(data.message ?? data.error ?? (ok ? 'Synced.' : 'The sync did not finish. Try again.')), error: !ok })
    if (ok && data.changed && data.report && data.results && data.insight) {
      onUploaded('sales', data.report as IntakeReport, data.results as DataResults, data.insight as Insight)
    }
    await load()
  }, [business.id, load, onUploaded])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const res = await fetch('/api/connect/config').catch(() => null)
      const cfg = (await res?.json().catch(() => null)) as { square?: boolean } | null
      if (cancelled) return
      if (!cfg?.square) {
        setConfigured(false)
        onUnavailable()
        return
      }
      setConfigured(true)
      const current = await load()
      if (cancelled || autoRan.current) return
      // Coming back from Square, or a day since the last sync: read new sales once.
      const params = new URLSearchParams(window.location.search)
      const back = params.get('connected') === 'square'
      const err = params.get('connect_error')
      if (back || err) {
        params.delete('connected')
        params.delete('connect_error')
        params.delete('connect_message')
        const q = params.toString()
        window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}`)
      }
      if (err) setMessage({ text: err, error: true })
      const stale = current?.status === 'active' && (!current.last_synced_at || Date.now() - Date.parse(current.last_synced_at) > AUTO_SYNC_AFTER_MS)
      if (current?.status === 'active' && (back || stale)) {
        autoRan.current = true
        void sync()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [load, sync, onUnavailable])

  async function connect() {
    setBusy('connect')
    setMessage(null)
    const { ok, data } = await call('/api/connect/square/start', { businessId: business.id, consent })
    if (ok && typeof data.url === 'string') {
      window.location.assign(data.url)
      return
    }
    setBusy(null)
    setMessage({ text: String(data.error ?? 'Square could not be opened. Try again.'), error: true })
  }

  async function disconnect() {
    setBusy('disconnect')
    const { ok, data } = await call('/api/connect/square/disconnect', { businessId: business.id })
    setBusy(null)
    setMessage({ text: String(data.message ?? data.error ?? ''), error: !ok })
    await load()
  }

  if (!configured) return null
  const connected = row && row.status !== 'revoked'
  const statusLabel = !connected ? 'Not connected' : row.status === 'error' ? 'Needs attention' : 'Connected'

  return (
    <li className="rounded-2xl border border-stone-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-100 text-stone-800">
          <Icon name="grid" className="h-5 w-5" />
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${
            connected && row.status === 'active' ? 'bg-green-50 text-green-800' : connected ? 'bg-red-50 text-red-800' : 'bg-stone-100 text-stone-700'
          }`}
        >
          {connected && row.status === 'active' && <Icon name="check" className="h-3.5 w-3.5" />}
          {statusLabel}
        </span>
      </div>
      <h3 className="mt-3 font-semibold text-stone-900">Square</h3>
      {connected ? (
        <>
          <p className="mt-1 text-sm leading-relaxed text-stone-700">
            {row.last_synced_at ? `Last synced ${when(row.last_synced_at)}.` : 'Not synced yet.'} Prices you approve are written back to Square.
          </p>
          {row.last_error && <p className="mt-1 text-sm text-red-800">{row.last_error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy !== null} onClick={() => void sync()}>
              <Icon name="refresh" className="h-4 w-4" />
              {busy === 'sync' ? 'Syncing' : 'Sync now'}
            </button>
            <button type="button" className={button} disabled={busy !== null} onClick={() => void disconnect()}>
              {busy === 'disconnect' ? 'Disconnecting' : 'Disconnect'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm leading-relaxed text-stone-700">Sync item sales from your Square point of sale, and send approved prices back.</p>
          <label className="mt-3 flex items-start gap-2 text-sm text-stone-800">
            <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>Meridian may analyse this shop&apos;s sales to suggest prices for this shop only.</span>
          </label>
          <button type="button" className={`${button} mt-3`} disabled={!consent || busy !== null} onClick={() => void connect()}>
            <Icon name="arrow-right" className="h-4 w-4" />
            {busy === 'connect' ? 'Opening Square' : 'Connect Square'}
          </button>
        </>
      )}
      {message && (
        <p role={message.error ? 'alert' : 'status'} className={`mt-2 text-sm ${message.error ? 'text-red-800' : 'text-stone-700'}`}>
          {message.text}
        </p>
      )}
    </li>
  )
}
