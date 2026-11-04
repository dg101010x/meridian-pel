'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { checkAccess } from '@/lib/access'
import { supabase } from '@/lib/supabase'

// The old address. It sends the signed-in user to their first business, or to onboarding if they have none.
export default function DashboardRedirect() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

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
        setError(access.message)
        return
      }
      const { data: businesses, error: loadError } = await supabase
        .from('businesses')
        .select('id')
        .order('created_at', { ascending: true })
        .limit(1)
      if (cancelled) return
      if (loadError) {
        setError(loadError.message)
        return
      }
      router.replace(businesses && businesses.length > 0 ? `/b/${businesses[0].id}/home` : '/onboarding')
    })()
    return () => {
      cancelled = true
    }
  }, [router])

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 px-6">
        <div className="max-w-md text-center">
          <h1 className="font-serif text-3xl">Your dashboard did not load</h1>
          <p role="alert" className="mt-3 text-stone-600">
            {error}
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
  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50">
      <p aria-live="polite" className="font-serif text-2xl text-stone-700">
        Loading your dashboard
      </p>
    </div>
  )
}
