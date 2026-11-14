'use client'

import { useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BrandLink, focusRing } from '@/app/_ui/brand'
import Link from 'next/link'
import { checkAccess } from '@/lib/access'
import { supabase } from '@/lib/supabase'
import { parseView } from '@/lib/view'
import { ShopHeader, ShopResults, SyncPanel } from './_components/shop-body'
import type { Approve } from './_components/price-card'
import { NOT_ENOUGH_DATA, estimateProblem, type ShopConnection, type SyncState } from './copy'

type Guard = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' }
type Stored = { computed_at: string; payload: Record<string, unknown> | null }

const MAX_CALLS = 400 // a safety stop: far more than any backfill needs

async function bearer(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

export default function Shop() {
  const router = useRouter()
  const params = useParams<{ connectionId: string }>()
  const connectionId = params?.connectionId
  const [guard, setGuard] = useState<Guard>({ status: 'loading' })
  const [connection, setConnection] = useState<ShopConnection | null | undefined>(undefined)
  const [stored, setStored] = useState<Stored | null>(null)
  const [sync, setSync] = useState<SyncState>({ phase: 'idle' })
  const [estimateReason, setEstimateReason] = useState<string | null>(null)
  const [writeback, setWriteback] = useState(false)

  const load = useCallback(async () => {
    if (!connectionId) return
    const { data: c, error } = await supabase
      .from('sq_connections')
      .select('id, env, location_name, status, created_at, last_sync_at, sync_cursor')
      .eq('id', connectionId)
      .maybeSingle()
    if (error) {
      setGuard({ status: 'error', message: 'We could not load this shop. Refresh to try again.' })
      return
    }
    setConnection((c as ShopConnection | null) ?? null)
    if (!c) return
    const { data: r } = await supabase
      .from('sq_results')
      .select('computed_at, payload')
      .eq('connection_id', connectionId)
      .order('computed_at', { ascending: false })
      .limit(1)
    setStored(((r ?? [])[0] as Stored | undefined) ?? null)
  }, [connectionId])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) {
        router.replace('/login')
        return
      }
      const access = await checkAccess(supabase)
      if (cancelled) return
      if (access.status === 'waitlist') {
        router.replace('/waitlist')
        return
      }
      if (access.status === 'error') {
        setGuard({ status: 'error', message: access.message })
        return
      }
      setGuard({ status: 'ready' })
      await load()
      const wb = await fetch('/api/square/price-changes', { cache: 'no-store' }).catch(() => null)
      const wbBody = wb?.ok ? ((await wb.json().catch(() => ({}))) as { enabled?: boolean }) : {}
      if (!cancelled) setWriteback(wbBody.enabled === true)
    })()
    return () => {
      cancelled = true
    }
  }, [router, load])

  async function syncNow() {
    if (!connectionId) return
    setEstimateReason(null)
    setSync({ phase: 'running', through: connection?.sync_cursor ?? null })
    try {
      for (let i = 0; i < MAX_CALLS; i++) {
        const token = await bearer()
        if (!token) {
          router.replace('/login')
          return
        }
        const res = await fetch('/api/square/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ connectionId }),
        })
        const body = (await res.json().catch(() => ({}))) as {
          done?: boolean
          throughDay?: string | null
          error?: string
          estimate?: { ok: boolean; reason?: string }
        }
        if (res.status === 409) {
          setSync({ phase: 'reconnect' })
          return
        }
        if (res.status === 404) {
          setSync({ phase: 'error', message: 'We could not find this connection. It may have been disconnected.' })
          return
        }
        if (!res.ok) {
          setSync({
            phase: 'error',
            message: res.status === 502 ? 'Square did not answer as expected. Try Sync now again in a moment.' : (body.error ?? 'Syncing did not finish. Try again in a moment.'),
          })
          return
        }
        if (body.throughDay) setSync({ phase: 'running', through: body.throughDay })
        if (body.done) {
          if (body.estimate && !body.estimate.ok) setEstimateReason(body.estimate.reason ?? 'engine_failed')
          setSync({ phase: 'idle' })
          await load()
          return
        }
      }
      setSync({ phase: 'error', message: 'Syncing is taking longer than expected. Press Sync now to continue.' })
      await load()
    } catch {
      setSync({ phase: 'error', message: 'We could not reach the server. Check your connection and try again.' })
    }
  }

  const approve: Approve = async (recId) => {
    const token = await bearer()
    if (!token) {
      router.replace('/login')
      return { ok: false, message: 'Sign in again to continue.' }
    }
    // Pressing "Yes, change it" on the card is the owner's confirmation that Meridian may write to Square.
    const res = await fetch('/api/square/price-changes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ connectionId, recId, confirm: true }),
    })
    const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string; already?: boolean }
    if (res.ok) {
      await load()
      return { ok: true, already: body.already === true }
    }
    if (body.reason === 'reconnect') return { ok: false, message: 'This connection needs to be reconnected before prices can change.' }
    return { ok: false, message: body.error ?? 'The price was not changed. Try again in a moment.' }
  }

  const view = useMemo(() => parseView(stored?.payload?.view), [stored])
  const note = useMemo(() => {
    if (estimateReason) return estimateProblem(estimateReason)
    if (!view && stored?.payload?.status === 'insufficient_data') return NOT_ENOUGH_DATA
    return null
  }, [estimateReason, view, stored])

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-4 sm:px-8">
        <BrandLink />
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-6 px-5 pb-16 sm:px-8">
        {guard.status === 'loading' && (
          <p aria-live="polite" className="font-serif text-2xl text-stone-700">
            One moment
          </p>
        )}
        {guard.status === 'error' && (
          <p role="alert" className="rounded-2xl border border-orange-200 bg-orange-50 p-4 text-orange-900">
            {guard.message}
          </p>
        )}
        {guard.status === 'ready' && connection === undefined && (
          <p aria-live="polite" className="text-stone-600">
            Loading
          </p>
        )}
        {guard.status === 'ready' && connection === null && (
          <div className="rounded-2xl border border-stone-200 bg-white p-6">
            <h1 className="font-serif text-2xl">We could not find that shop</h1>
            <p className="mt-2 text-stone-700">It may have been disconnected.</p>
            <Link
              href="/connect"
              className={`mt-4 inline-flex min-h-11 items-center rounded-full bg-stone-900 px-5 text-sm font-semibold text-white ${focusRing}`}
            >
              Back to Connect your shop
            </Link>
          </div>
        )}
        {guard.status === 'ready' && connection && (
          <>
            <ShopHeader connection={connection} />
            <SyncPanel connection={connection} sync={sync} onSync={syncNow} />
            <ShopResults view={view} note={note} approve={writeback && connection.status === 'active' ? approve : undefined} />
          </>
        )}
      </main>
    </div>
  )
}
