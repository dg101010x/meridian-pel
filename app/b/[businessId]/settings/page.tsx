'use client'

import { useEffect, useId, useState, type FormEvent } from 'react'
import { focusRing } from '@/app/_ui/brand'
import type { Business } from '@/lib/business'
import { locationLabel } from '@/lib/business'
import {
  COMPETITION_SCOPES,
  DESCRIPTION_WORD_LIMIT,
  INDUSTRIES,
  allowedScopes,
  defaultScope,
  normalizeDescription,
  wordCount,
  type CompetitionScope,
} from '@/lib/industries'
import { supabase } from '@/lib/supabase'
import { useBusiness } from '../business-context'
import { PageHeader } from '../page-header'
import { problemWith, type Draft } from './validate'

const FIELD = `min-h-11 w-full rounded-xl border border-stone-300 bg-white px-4 text-base ${focusRing}`
const LABEL = 'mb-1.5 block text-sm font-semibold text-stone-800'
const CARD = 'rounded-2xl border border-stone-200 bg-white p-5 sm:p-6'

const draftOf = (b: Business): Draft => ({ name: b.name, description: b.description, industry: b.industry, scope: b.competition_scope })

// Keyed by business, so switching business starts the form over from that business's row.
export default function SettingsPage() {
  const { business } = useBusiness()
  return <SettingsBody key={business.id} />
}

function SettingsBody() {
  const { business, email, setBusiness, signOut } = useBusiness()
  const [draft, setDraft] = useState<Draft>(() => draftOf(business))
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const ids = { name: useId(), description: useId(), industry: useId(), scope: useId() }

  useEffect(() => {
    let cancelled = false
    supabase.auth.getUser().then(({ data }) => !cancelled && setUserId(data.user?.id ?? null))
    return () => {
      cancelled = true
    }
  }, [])

  const words = wordCount(draft.description)
  const scopes = allowedScopes(draft.industry)
  const dirty =
    draft.name.trim() !== business.name ||
    normalizeDescription(draft.description) !== business.description ||
    draft.industry !== business.industry ||
    draft.scope !== business.competition_scope

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setMessage(null)
    setDraft((d) => ({ ...d, [key]: value }))
  }

  const changeIndustry = (industry: string) => {
    setMessage(null)
    setDraft((d) => ({ ...d, industry, scope: allowedScopes(industry).some((s) => s.value === d.scope) ? d.scope : defaultScope(industry) }))
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    const problem = problemWith(draft)
    if (problem) return setMessage({ tone: 'error', text: problem })
    setSaving(true)
    setMessage(null)
    const { data, error } = await supabase
      .from('businesses')
      .update({
        name: draft.name.trim(),
        description: normalizeDescription(draft.description),
        industry: draft.industry,
        competition_scope: draft.scope,
      })
      .eq('id', business.id)
      .select('*')
      .single()
    setSaving(false)
    if (error || !data) {
      return setMessage({ tone: 'error', text: 'Your changes were not saved. Check your connection and try again.' })
    }
    const row = data as Business
    setBusiness(row)
    setDraft(draftOf(row))
    setMessage({ tone: 'ok', text: 'Saved.' })
  }

  const location = locationLabel(business)

  return (
    <>
      <PageHeader title="Settings" description="Your business profile and your account." />

      <form onSubmit={save} className={CARD} aria-labelledby="profile-heading">
        <h2 id="profile-heading" className="font-serif text-2xl">
          Business profile
        </h2>
        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <label htmlFor={ids.name} className={LABEL}>
              Business name
            </label>
            <input id={ids.name} value={draft.name} onChange={(e) => set('name', e.target.value)} maxLength={120} className={FIELD} />
          </div>
          <div>
            <label htmlFor={ids.industry} className={LABEL}>
              Industry
            </label>
            <select id={ids.industry} value={draft.industry} onChange={(e) => changeIndustry(e.target.value)} className={FIELD}>
              {!INDUSTRIES.some((i) => i.id === draft.industry) && <option value={draft.industry}>{draft.industry}</option>}
              {INDUSTRIES.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label htmlFor={ids.description} className={LABEL}>
              Description
            </label>
            <textarea
              id={ids.description}
              value={draft.description}
              onChange={(e) => set('description', e.target.value)}
              rows={3}
              aria-describedby={`${ids.description}-count`}
              className={`w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-base ${focusRing}`}
            />
            <p id={`${ids.description}-count`} className={`mt-1.5 text-right font-mono text-sm ${words > DESCRIPTION_WORD_LIMIT ? 'font-semibold text-red-700' : 'text-stone-600'}`}>
              {words} / {DESCRIPTION_WORD_LIMIT} words
            </p>
          </div>
          <div>
            <label htmlFor={ids.scope} className={LABEL}>
              Who you compete with
            </label>
            <select id={ids.scope} value={draft.scope} onChange={(e) => set('scope', e.target.value as CompetitionScope)} className={FIELD}>
              {scopes.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-sm text-stone-600">{COMPETITION_SCOPES.find((s) => s.value === draft.scope)?.hint}</p>
          </div>
          <div>
            <span className={LABEL}>Location</span>
            <p className="flex min-h-11 items-center rounded-xl bg-stone-100 px-4 text-stone-800">{location || 'Not set'}</p>
            <p className="mt-1.5 text-sm text-stone-600">Editing the location comes later.</p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button
            type="submit"
            disabled={saving || !dirty}
            className={`inline-flex min-h-11 items-center rounded-full bg-stone-900 px-6 text-sm font-semibold text-white hover:bg-stone-700 disabled:opacity-40 ${focusRing}`}
          >
            {saving ? 'Saving' : 'Save changes'}
          </button>
          <p aria-live="polite" role={message?.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${message?.tone === 'error' ? 'font-semibold text-red-800' : 'text-green-800'}`}>
            {message?.text}
          </p>
        </div>
      </form>

      <section aria-labelledby="account-heading" className={`${CARD} mt-6`}>
        <h2 id="account-heading" className="font-serif text-2xl">
          Account
        </h2>
        <p className="mt-3 text-sm text-stone-600">Signed in as</p>
        <p className="break-words font-semibold text-stone-900">{email || 'Unknown email'}</p>
        <button
          type="button"
          onClick={() => void signOut()}
          className={`mt-4 inline-flex min-h-11 items-center rounded-full border border-stone-300 bg-white px-5 text-sm font-semibold text-stone-900 hover:bg-stone-50 ${focusRing}`}
        >
          Sign out
        </button>
      </section>

      {userId !== null && business.owner_id === userId && (
        <section aria-labelledby="danger-heading" className="mt-6 rounded-2xl border border-red-200 bg-white p-5 sm:p-6">
          <h2 id="danger-heading" className="font-serif text-2xl text-red-900">
            Danger zone
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-700">
            Deleting a business removes its uploads, results and history for good. It cannot be done from here yet: contact support and we will do it for you.
          </p>
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="mt-4 inline-flex min-h-11 cursor-not-allowed items-center rounded-full border border-red-200 bg-red-50 px-5 text-sm font-semibold text-red-900 opacity-60"
          >
            Delete business (contact support)
          </button>
        </section>
      )}
    </>
  )
}
