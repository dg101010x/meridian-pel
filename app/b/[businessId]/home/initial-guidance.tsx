'use client'

import { useCallback, useEffect, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { modelLabel } from '@/lib/ai/labels'
import type { Business, Insight } from '@/lib/business'
import { supabase } from '@/lib/supabase'

type GuidanceState =
  | { status: 'loading' }
  | { status: 'ready'; insight: Insight }
  | { status: 'error'; message: string }

export function InitialGuidance({ business }: { business: Business }) {
  const [state, setState] = useState<GuidanceState>({ status: 'loading' })
  const [rewriting, setRewriting] = useState(false)

  const request = useCallback(
    async (force: boolean): Promise<Insight> => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Your session ended. Sign in again.')
      const res = await fetch('/api/insights/initial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ businessId: business.id, force }),
      })
      const json = (await res.json().catch(() => ({}))) as { insight?: Insight; error?: string }
      if (!res.ok || !json.insight) throw new Error(json.error ?? 'Could not write guidance right now.')
      return json.insight
    },
    [business.id],
  )

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data } = await supabase
        .from('ai_insights')
        .select('*')
        .eq('business_id', business.id)
        .eq('scope', 'initial')
        .order('created_at', { ascending: false })
        .limit(1)
      const stored = data?.[0] as Insight | undefined
      if (stored && new Date(stored.created_at) >= new Date(business.updated_at)) {
        if (!cancelled) setState({ status: 'ready', insight: stored })
        return
      }
      try {
        const insight = await request(false)
        if (!cancelled) setState({ status: 'ready', insight })
      } catch (err) {
        if (!cancelled) setState({ status: 'error', message: (err as Error).message })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [business.id, business.updated_at, request])

  async function rewrite() {
    setRewriting(true)
    try {
      const insight = await request(true)
      setState({ status: 'ready', insight })
    } catch (err) {
      setState({ status: 'error', message: (err as Error).message })
    } finally {
      setRewriting(false)
    }
  }

  const points = state.status === 'ready' ? state.insight.body.split('\n').filter(Boolean) : []
  const fromModel = state.status === 'ready' && state.insight.grounding?.source === 'model'

  return (
    <section
      aria-labelledby="guidance-heading"
      aria-busy={state.status === 'loading' || rewriting}
      className="h-full rounded-3xl border-2 border-dashed border-stone-300 bg-white p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="inline-flex items-center gap-2 rounded-full bg-orange-50 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-orange-800">
          <Icon name="sparkle" className="h-3.5 w-3.5" />
          Guidance, not measured
        </p>
        {state.status === 'ready' && (
          <button
            type="button"
            onClick={rewrite}
            disabled={rewriting}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 px-4 text-sm font-semibold text-stone-700 transition hover:border-stone-500 disabled:opacity-60 ${focusRing}`}
          >
            <Icon name="refresh" className="h-4 w-4" />
            {rewriting ? 'Writing' : 'Write it again'}
          </button>
        )}
      </div>

      <h2 id="guidance-heading" className="mt-5 font-serif text-3xl sm:text-4xl">
        A first read on your pricing
      </h2>

      {state.status === 'loading' && (
        <div className="mt-6 space-y-4" aria-live="polite">
          <p className="text-sm text-stone-600">Writing guidance from your profile</p>
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-3 w-full animate-pulse rounded bg-stone-100" />
              <div className="h-3 w-4/5 animate-pulse rounded bg-stone-100" />
            </div>
          ))}
        </div>
      )}

      {state.status === 'error' && (
        <div className="mt-6">
          <p role="alert" className="text-stone-700">
            {state.message}
          </p>
          <button
            type="button"
            onClick={rewrite}
            className={`mt-4 min-h-11 rounded-full bg-stone-900 px-5 text-sm font-semibold text-white ${focusRing}`}
          >
            Try again
          </button>
        </div>
      )}

      {state.status === 'ready' && (
        <>
          <ul className="mt-6 space-y-4">
            {points.map((point, i) => (
              <li key={i} className="flex gap-3 leading-relaxed text-stone-800">
                <span aria-hidden="true" className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-orange-700" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
          <p className="mt-6 border-t border-stone-100 pt-4 text-sm text-stone-600">
            {fromModel
              ? `Written by ${modelLabel(state.insight.model)} using only your profile.`
              : 'Written from general rules for businesses like yours, using your profile.'}{' '}
            Nothing here comes from your sales yet.
          </p>
        </>
      )}
    </section>
  )
}
