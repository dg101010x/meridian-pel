'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { BrandLink, focusRing } from '@/app/_ui/brand'
import { checkAccess } from '@/lib/access'
import { supabase } from '@/lib/supabase'
import { bannerFor, type Banner, type ConnectionRow } from './copy'
import { BannerView, ConnectionCard, ConsentBlock } from './parts'

type Guard = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' }

async function bearer(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

export default function Hub() {
  const router = useRouter()
  const [guard, setGuard] = useState<Guard>({ status: 'loading' })
  const [banner, setBanner] = useState<Banner | null>(null)
  const [rows, setRows] = useState<ConnectionRow[] | null>(null)
  const [starting, setStarting] = useState<'sandbox' | 'production' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('sq_connections')
      .select('id, env, location_name, status, created_at, last_sync_at')
      .order('created_at', { ascending: false })
    if (error) {
      setProblem('We could not load your connections. Refresh to try again.')
      setRows([])
      return
    }
    setRows((data ?? []) as ConnectionRow[])
  }, [])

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
      // Read the message the callback left in the address, then clear it so a refresh does not repeat it.
      const q = new URLSearchParams(window.location.search)
      const found = bannerFor({ connected: q.get('connected'), error: q.get('error') })
      if (found) {
        setBanner(found)
        window.history.replaceState(null, '', '/connect')
      }
      setGuard({ status: 'ready' })
      await load()
    })()
    return () => {
      cancelled = true
    }
  }, [router, load])

  async function connect(env: 'sandbox' | 'production') {
    setProblem(null)
    setStarting(env)
    try {
      const token = await bearer()
      if (!token) {
        router.replace('/login')
        return
      }
      const res = await fetch('/api/square/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ env }),
      })
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
      if (!res.ok || !body.url) {
        setProblem(body.error ?? 'We could not start the connection. Try again in a moment.')
        return
      }
      window.location.assign(body.url)
    } catch {
      setProblem('We could not reach the server. Check your connection and try again.')
    } finally {
      setStarting(null)
    }
  }

  async function disconnect(id: string) {
    setProblem(null)
    setDisconnecting(id)
    try {
      const token = await bearer()
      if (!token) {
        router.replace('/login')
        return
      }
      const res = await fetch('/api/square/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ connectionId: id }),
      })
      // 404 means it is already gone, which is what the person wanted.
      if (!res.ok && res.status !== 404) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setProblem(body.error ?? 'We could not disconnect. Try again.')
        return
      }
      setConfirmId(null)
      setBanner({ tone: 'good', text: 'Disconnected. Everything we stored for that shop was deleted.' })
      await load()
    } catch {
      setProblem('We could not reach the server. Check your connection and try again.')
    } finally {
      setDisconnecting(null)
    }
  }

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

        {guard.status === 'ready' && (
          <>
            <div>
              <h1 className="font-serif text-3xl sm:text-4xl">Connect your shop</h1>
              <p className="mt-3 text-stone-700">
                Link your Square account so Meridian can look at what you sell and suggest better prices. You choose
                what to share on the Square page, and you can disconnect at any time.
              </p>
            </div>

            {banner && <BannerView banner={banner} />}

            <ConsentBlock />

            <section aria-labelledby="connect-heading" className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
              <h2 id="connect-heading" className="font-serif text-xl">
                Connect with Square
              </h2>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => connect('sandbox')}
                  disabled={starting !== null}
                  className={`min-h-12 rounded-full bg-stone-900 px-6 font-semibold text-white disabled:opacity-60 ${focusRing}`}
                >
                  {starting === 'sandbox' ? 'Opening Square' : 'Connect Square sandbox'}
                </button>
                <button
                  type="button"
                  onClick={() => connect('production')}
                  disabled={starting !== null}
                  className={`min-h-12 rounded-full border border-stone-300 bg-white px-6 font-semibold text-stone-900 hover:bg-stone-100 disabled:opacity-60 ${focusRing}`}
                >
                  {starting === 'production' ? 'Opening Square' : 'Connect Square (live account)'}
                </button>
              </div>
              <p className="mt-3 text-sm text-stone-600">
                Sandbox is a practice account with made-up data. The live account is your real shop.
              </p>
              {problem && (
                <p role="alert" className="mt-3 text-sm font-medium text-orange-800">
                  {problem}
                </p>
              )}
            </section>

            <section aria-labelledby="connections-heading">
              <h2 id="connections-heading" className="font-serif text-xl">
                Your connections
              </h2>
              {rows === null ? (
                <p aria-live="polite" className="mt-3 text-stone-600">
                  Loading
                </p>
              ) : rows.length === 0 ? (
                <p className="mt-3 text-stone-600">Nothing connected yet.</p>
              ) : (
                <ul className="mt-3 space-y-4">
                  {rows.map((row) => (
                    <ConnectionCard
                      key={row.id}
                      row={row}
                      confirming={confirmId === row.id}
                      busy={disconnecting === row.id}
                      onAsk={() => setConfirmId(row.id)}
                      onCancel={() => setConfirmId(null)}
                      onConfirm={() => disconnect(row.id)}
                    />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
