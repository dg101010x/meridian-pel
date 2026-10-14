'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { BrandLink, focusRing } from '@/app/_ui/brand'
import { CONTACT_EMAIL, checkAccess } from '@/lib/access'
import { supabase } from '@/lib/supabase'

type State =
  | { status: 'loading' }
  | { status: 'ready'; email: string; saved: boolean }
  | { status: 'error'; message: string }

export default function WaitlistPage() {
  const router = useRouter()
  const [state, setState] = useState<State>({ status: 'loading' })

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
      if (access.status === 'allowed') {
        router.replace('/dashboard')
        return
      }
      if (access.status === 'error') {
        setState({ status: 'error', message: access.message })
        return
      }
      // Only claim a saved place if the save actually worked.
      const { error } = await supabase.rpc('join_waitlist')
      if (!cancelled) setState({ status: 'ready', email: data.session.user.email ?? '', saved: !error })
    })()
    return () => {
      cancelled = true
    }
  }, [router])

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  return (
    <div className="flex min-h-screen flex-col bg-stone-50 text-stone-900">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <BrandLink />
        <button
          type="button"
          onClick={signOut}
          className={`min-h-11 rounded-full px-4 text-sm font-semibold text-stone-700 hover:bg-stone-100 ${focusRing}`}
        >
          Sign out
        </button>
      </header>

      <main className="flex flex-1 items-center justify-center px-5 pb-16">
        <div className="w-full max-w-lg rounded-3xl border border-stone-200 bg-white p-8 text-center shadow-sm sm:p-12">
          {state.status === 'loading' && (
            <p aria-live="polite" className="font-serif text-2xl text-stone-700">
              One moment
            </p>
          )}

          {state.status === 'error' && (
            <>
              <h1 className="font-serif text-3xl">Something went wrong</h1>
              <p role="alert" className="mt-3 text-stone-600">
                {state.message}
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className={`mt-6 min-h-12 rounded-full bg-stone-900 px-6 font-semibold text-white ${focusRing}`}
              >
                Try again
              </button>
            </>
          )}

          {state.status === 'ready' && (
            <>
              <p className="inline-block rounded-full bg-orange-50 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-orange-800">
                Waitlist
              </p>
              <h1 className="mt-5 font-serif text-4xl leading-tight sm:text-5xl">
                {state.saved ? "You're on the list." : 'Meridian is invite-only for now.'}
              </h1>
              <p className="mt-5 leading-relaxed text-stone-700">
                Meridian is ready. For now we are keeping it exclusive and letting people in a few at a time, so we
                have put you on a waitlist.
              </p>
              {state.saved && state.email && (
                <p className="mt-4 text-sm text-stone-600">
                  We saved your place under <span className="font-semibold text-stone-800">{state.email}</span>.
                </p>
              )}
              {!state.saved && (
                <p role="status" className="mt-4 text-sm text-stone-600">
                  We could not save your place just now. Email us below and we will add you.
                </p>
              )}
              <p className="mt-6 text-stone-700">
                For any further details, ask{' '}
                <a
                  href={`mailto:${CONTACT_EMAIL}?subject=Meridian%20waitlist`}
                  className={`rounded font-semibold text-stone-900 underline decoration-stone-400 underline-offset-4 hover:decoration-stone-900 ${focusRing}`}
                >
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
