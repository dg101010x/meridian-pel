import type { Tiles as TilesData } from '@/lib/view'

/** Three small numbers. Profit shows only when the engine could work it out. */
export function Tiles({ tiles }: { tiles: TilesData }) {
  return (
    <section aria-label="At a glance" className="mb-10">
      <dl className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-600">Profit per week</dt>
          {tiles.profit_per_week ? (
            <dd className="mt-2 font-serif text-3xl tabular-nums">{tiles.profit_per_week.label}</dd>
          ) : (
            <dd className="mt-2 text-sm leading-relaxed text-stone-600">Add unit costs to see profit</dd>
          )}
        </div>
        <Count label="On watch" value={tiles.on_watch} />
        <Count label="Guards active" value={tiles.guards_active} />
      </dl>
    </section>
  )
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-5">
      <dt className="text-xs font-medium uppercase tracking-wider text-stone-600">{label}</dt>
      <dd className="mt-2 font-serif text-3xl tabular-nums">{value}</dd>
    </div>
  )
}
