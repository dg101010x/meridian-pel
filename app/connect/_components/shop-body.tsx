import Link from 'next/link'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { PricePoints } from '@/app/dashboard/price-points'
import { Runway } from '@/app/dashboard/runway'
import { Tiles } from '@/app/dashboard/tiles'
import type { ViewPayload } from '@/lib/view'
import { EMPTY_STATE, freshnessText, progressText, statusText, type ShopConnection, type SyncState } from '../copy'
import { EnvBadge } from '../parts'
import { Ideas } from './ideas'
import type { Approve } from './price-card'

export function ShopHeader({ connection }: { connection: ShopConnection }) {
  return (
    <div>
      <Link
        href="/connect"
        className={`inline-flex min-h-11 items-center gap-1.5 rounded-full text-sm font-semibold text-stone-700 underline-offset-4 hover:underline ${focusRing}`}
      >
        <Icon name="arrow-left" className="h-4 w-4" />
        All connections
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <EnvBadge env={connection.env} />
        <h1 className="font-serif text-3xl sm:text-4xl">{connection.location_name || 'Your shop'}</h1>
      </div>
      <p className="mt-2 text-stone-700">{statusText(connection.status)}</p>
    </div>
  )
}

/** Data freshness, the Sync now button, live progress and the error states. */
export function SyncPanel({
  connection,
  sync,
  onSync,
}: {
  connection: ShopConnection
  sync: SyncState
  onSync: () => void
}) {
  const running = sync.phase === 'running'
  const usable = connection.status === 'active'
  return (
    <section aria-labelledby="sync-heading" className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <h2 id="sync-heading" className="font-serif text-xl">
        Your sales data
      </h2>
      <p className="mt-2 text-sm text-stone-700">{freshnessText(connection)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onSync}
          disabled={running || !usable}
          className={`inline-flex min-h-12 items-center gap-2 rounded-full bg-stone-900 px-6 font-semibold text-white hover:bg-stone-700 disabled:opacity-60 ${focusRing}`}
        >
          <Icon name="refresh" className="h-4 w-4" />
          {running ? 'Syncing' : 'Sync now'}
        </button>
        <p role="status" aria-live="polite" className="text-sm text-stone-700">
          {running ? progressText(sync.through) : ''}
        </p>
      </div>
      {!usable && (
        <p role="alert" className="mt-3 text-sm font-medium text-orange-800">
          This connection needs to be reconnected before it can sync.{' '}
          <Link href="/connect" className={`rounded underline ${focusRing}`}>
            Go to Connect your shop
          </Link>
        </p>
      )}
      {sync.phase === 'reconnect' && (
        <p role="alert" className="mt-3 text-sm font-medium text-orange-800">
          Square no longer lets us read this shop. Reconnect it to keep syncing.{' '}
          <Link href="/connect" className={`rounded underline ${focusRing}`}>
            Go to Connect your shop
          </Link>
        </p>
      )}
      {sync.phase === 'error' && (
        <p role="alert" className="mt-3 text-sm font-medium text-orange-800">
          {sync.message}
        </p>
      )}
    </section>
  )
}

/** The owner view when there is one, otherwise a calm empty state or the engine's plain-English status. */
export function ShopResults({ view, note, approve }: { view: ViewPayload | null; note: string | null; approve?: Approve }) {
  return (
    <>
      {note && (
        <p role="status" className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-4 text-sm leading-relaxed text-stone-700">
          {note}
        </p>
      )}
      {view ? (
        <>
          <Ideas view={view} approve={approve} />
          <Tiles tiles={view.tiles} />
          <PricePoints view={view} />
          <Runway runway={view.runway} />
        </>
      ) : (
        !note && (
          <section className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
            <h2 className="font-serif text-2xl">{EMPTY_STATE}</h2>
            <p className="mt-2 text-sm text-stone-600">
              Press Sync now. Once Meridian has read your sales, your price ideas appear here.
            </p>
          </section>
        )
      )}
    </>
  )
}
