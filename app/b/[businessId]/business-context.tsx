'use client'

// Everything a signed-in page needs, loaded once for the whole /b/[businessId] area: the session, the invite-only
// access check, the list of the owner's businesses, the selected business, and its latest measured results.
// Pages read it with useBusiness(); nothing below the layout repeats the guard.

import { useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { checkAccess } from '@/lib/access'
import type { Business, Insight } from '@/lib/business'
import type { IntakeReport, Kind } from '@/lib/data/intake'
import type { DataResults } from '@/lib/insights/data'
import type { ElasticityResult } from '@/lib/stats/elasticity'
import type { Forecast } from '@/lib/stats/forecast'
import type { InventoryResult } from '@/lib/stats/inventory'
import { supabase } from '@/lib/supabase'

export type Measured = { results: DataResults; insight: Insight | null; reports: Partial<Record<Kind, IntakeReport>> }

export const EMPTY_MEASURED: Measured = { results: { elasticity: null, forecast: null, inventory: null }, insight: null, reports: {} }

export type BusinessContextValue = {
  /** The signed-in user's email. */
  email: string
  /** Every business the user can open, oldest first. */
  businesses: Business[]
  business: Business
  measured: Measured
  /** False until the first read of the stored results has finished (an empty `measured` is then real, not pending). */
  loaded: boolean
  /** Reads the stored results again (after a cost change or a refresh). */
  reload: () => Promise<void>
  /** Applies the result of an upload without another read. */
  onUploaded: (kind: Kind, report: IntakeReport, results: DataResults, insight: Insight) => void
  /** Replaces the business row after a profile edit. */
  setBusiness: (business: Business) => void
  signOut: () => Promise<void>
}

const Ctx = createContext<BusinessContextValue | null>(null)

export function useBusiness(): BusinessContextValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('useBusiness must be used inside BusinessProvider')
  return value
}

type Guard =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; email: string; businesses: Business[] }

async function latest<T>(table: string, businessId: string, filter: Record<string, string>): Promise<T | null> {
  let q = supabase.from(table).select('*').eq('business_id', businessId)
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v)
  const { data } = await q.order('created_at', { ascending: false }).limit(1)
  return (data?.[0] as T | undefined) ?? null
}

export function BusinessProvider({ businessId, children }: { businessId: string; children: ReactNode }) {
  const router = useRouter()
  const [guard, setGuard] = useState<Guard>({ status: 'loading' })
  // Results are tagged with the business they belong to, so switching business shows "not loaded" at once
  // instead of the previous business's numbers.
  const [stored, setStored] = useState<{ id: string; measured: Measured } | null>(null)
  const measured = stored?.id === businessId ? stored.measured : EMPTY_MEASURED
  const loaded = stored?.id === businessId

  // Session, access and the list of businesses: once per visit, not once per page.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data } = await supabase.auth.getSession()
      const session = data.session
      if (!session) {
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
      const { data: rows, error } = await supabase.from('businesses').select('*').order('created_at', { ascending: true })
      if (cancelled) return
      if (error) {
        setGuard({ status: 'error', message: error.message })
        return
      }
      const businesses = (rows ?? []) as Business[]
      if (businesses.length === 0) {
        router.replace('/onboarding')
        return
      }
      setGuard({ status: 'ready', email: session.user.email ?? '', businesses })
    })()
    return () => {
      cancelled = true
    }
  }, [router])

  // The business in the URL. An id the user cannot open (RLS hides it) falls back to their first business.
  const selected = guard.status === 'ready' ? (guard.businesses.find((b) => b.id === businessId) ?? null) : null
  useEffect(() => {
    if (guard.status === 'ready' && !selected) router.replace(`/b/${guard.businesses[0].id}/home`)
  }, [guard, selected, router])

  const read = useCallback(async () => {
    const [elasticity, forecast, inventory, insight, salesUp, stockUp] = await Promise.all([
      latest<{ payload: ElasticityResult }>('computed_results', businessId, { kind: 'elasticity' }),
      latest<{ payload: Forecast }>('computed_results', businessId, { kind: 'forecast' }),
      latest<{ payload: InventoryResult }>('computed_results', businessId, { kind: 'inventory' }),
      latest<Insight>('ai_insights', businessId, { scope: 'data' }),
      latest<{ report: IntakeReport }>('data_uploads', businessId, { kind: 'sales' }),
      latest<{ report: IntakeReport }>('data_uploads', businessId, { kind: 'inventory' }),
    ])
    return {
      results: { elasticity: elasticity?.payload ?? null, forecast: forecast?.payload ?? null, inventory: inventory?.payload ?? null },
      insight,
      reports: { ...(salesUp ? { sales: salesUp.report } : {}), ...(stockUp ? { inventory: stockUp.report } : {}) },
    } satisfies Measured
  }, [businessId])

  // Results belong to one business: switching reads the new ones.
  const ready = Boolean(selected)
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    read().then((next) => {
      if (!cancelled) setStored({ id: businessId, measured: next })
    })
    return () => {
      cancelled = true
    }
  }, [ready, businessId, read])

  const reload = useCallback(async () => {
    setStored({ id: businessId, measured: await read() })
  }, [businessId, read])

  const onUploaded = useCallback(
    (kind: Kind, report: IntakeReport, results: DataResults, insight: Insight) => {
      setStored((s) => ({
        id: businessId,
        measured: { results, insight, reports: { ...(s?.id === businessId ? s.measured.reports : {}), [kind]: report } },
      }))
    },
    [businessId],
  )

  const setBusiness = useCallback((business: Business) => {
    setGuard((g) => (g.status === 'ready' ? { ...g, businesses: g.businesses.map((b) => (b.id === business.id ? business : b)) } : g))
  }, [])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    router.replace('/login')
  }, [router])

  const value = useMemo<BusinessContextValue | null>(
    () =>
      guard.status === 'ready' && selected
        ? { email: guard.email, businesses: guard.businesses, business: selected, measured, loaded, reload, onUploaded, setBusiness, signOut }
        : null,
    [guard, selected, measured, loaded, reload, onUploaded, setBusiness, signOut],
  )

  if (guard.status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 px-6">
        <div className="max-w-md text-center">
          <h1 className="font-serif text-3xl">Your dashboard did not load</h1>
          <p role="alert" className="mt-3 text-stone-600">
            {guard.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`mt-6 min-h-12 rounded-full bg-stone-900 px-6 font-semibold text-white ${focusRing}`}
          >
            Try again
          </button>
        </div>
      </div>
    )
  }
  if (!value) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50">
        <p aria-live="polite" className="font-serif text-2xl text-stone-700">
          Loading your dashboard
        </p>
      </div>
    )
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
