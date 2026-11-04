'use client'

import { Icon } from '@/app/_ui/icons'
import { useBusiness } from '../business-context'
import { PageHeader } from '../page-header'

export default function TeamPage() {
  const { business, email } = useBusiness()

  return (
    <>
      <PageHeader title="Team" description={`Who can see and change ${business.name}.`} />

      <section aria-labelledby="members-heading" className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
        <h2 id="members-heading" className="font-serif text-2xl">
          Members
        </h2>
        <ul role="list" className="mt-4 divide-y divide-stone-200">
          <li className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-stone-900 font-serif text-white">
                {(email[0] ?? '?').toUpperCase()}
              </span>
              <span className="min-w-0 break-words">
                <span className="block font-semibold text-stone-900">{email || 'You'}</span>
                <span className="block text-sm text-stone-600">You</span>
              </span>
            </span>
            <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-stone-800">Owner</span>
          </li>
        </ul>
      </section>

      <section aria-labelledby="invite-heading" className="mt-6 rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-5 sm:p-6">
        <h2 id="invite-heading" className="flex items-center gap-2 font-serif text-2xl text-stone-800">
          <Icon name="lock" className="h-5 w-5" />
          Invite teammates: coming soon
        </h2>
        <p className="mt-2 max-w-2xl leading-relaxed text-stone-700">
          Inviting people is not built yet, so for now this business is yours alone. When it arrives, there will be two roles.
        </p>
        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-white p-4">
            <dt className="font-semibold text-stone-900">Owner</dt>
            <dd className="mt-1 text-sm leading-relaxed text-stone-700">Created the business. Will be the one who decides who else is on it.</dd>
          </div>
          <div className="rounded-xl bg-white p-4">
            <dt className="font-semibold text-stone-900">Member</dt>
            <dd className="mt-1 text-sm leading-relaxed text-stone-700">Can open the numbers, upload data and ask Why. Will not manage the team.</dd>
          </div>
        </dl>
      </section>
    </>
  )
}
