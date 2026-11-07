import Link from 'next/link'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { CONSENT_TEXT, formatDate, statusText, type Banner, type ConnectionRow } from './copy'

export function BannerView({ banner }: { banner: Banner }) {
  const good = banner.tone === 'good'
  return (
    <div
      role={good ? 'status' : 'alert'}
      className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${
        good ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-orange-200 bg-orange-50 text-orange-900'
      }`}
    >
      <Icon name={good ? 'check' : 'shield'} className="mt-0.5 h-5 w-5 shrink-0" />
      <p>{banner.text}</p>
    </div>
  )
}

export function ConsentBlock() {
  return (
    <section aria-labelledby="consent-heading" className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <h2 id="consent-heading" className="flex items-center gap-2 font-serif text-xl text-stone-900">
        <Icon name="lock" className="h-5 w-5 text-orange-600" />
        What we read and keep
      </h2>
      <p className="mt-2 text-stone-700">{CONSENT_TEXT}</p>
    </section>
  )
}

export function EnvBadge({ env }: { env: ConnectionRow['env'] }) {
  const live = env === 'production'
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        live ? 'bg-stone-900 text-white' : 'bg-orange-100 text-orange-900'
      }`}
    >
      {live ? 'Live' : 'Sandbox'}
    </span>
  )
}

export function ConnectionCard({
  row,
  confirming,
  busy,
  onAsk,
  onCancel,
  onConfirm,
}: {
  row: ConnectionRow
  confirming: boolean
  busy: boolean
  onAsk: () => void
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <li className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <EnvBadge env={row.env} />
        <h3 className="font-serif text-lg text-stone-900">{row.location_name || 'Your shop'}</h3>
      </div>
      <p className="mt-2 text-sm text-stone-700">{statusText(row.status)}</p>
      <p className="mt-1 text-sm text-stone-600">Connected on {formatDate(row.created_at)}</p>
      <p className="text-sm text-stone-600">
        {row.last_sync_at ? `Last synced ${formatDate(row.last_sync_at)}` : 'Not synced yet'}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link
          href={`/connect/${row.id}`}
          className={`inline-flex min-h-11 items-center rounded-full bg-stone-900 px-5 text-sm font-semibold text-white hover:bg-stone-700 ${focusRing}`}
        >
          Open
        </Link>
        {confirming ? (
          <div role="group" aria-label="Confirm disconnect" className="w-full rounded-xl bg-stone-50 p-4">
            <p className="text-sm text-stone-800">
              Disconnect this shop? This stops our access and deletes everything we stored for it.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy}
                className={`min-h-11 rounded-full bg-stone-900 px-5 text-sm font-semibold text-white disabled:opacity-60 ${focusRing}`}
              >
                {busy ? 'Disconnecting' : 'Yes, disconnect'}
              </button>
              <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                className={`min-h-11 rounded-full border border-stone-300 px-5 text-sm font-semibold text-stone-800 hover:bg-stone-100 ${focusRing}`}
              >
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onAsk}
            className={`min-h-11 rounded-full border border-stone-300 px-5 text-sm font-semibold text-stone-800 hover:bg-stone-100 ${focusRing}`}
          >
            Disconnect
          </button>
        )}
      </div>
    </li>
  )
}
