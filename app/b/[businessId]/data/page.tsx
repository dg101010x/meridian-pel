'use client'

import { useCallback, useState } from 'react'
import { Icon, type IconName } from '@/app/_ui/icons'
import { UploadCard } from '@/app/dashboard/upload-card'
import { useBusiness } from '../business-context'
import { PageHeader } from '../page-header'
import { SquareConnection } from './square-connection'
import { UploadHistory } from './upload-history'

export default function DataPage() {
  const { business, measured, onUploaded } = useBusiness()
  const [squareOff, setSquareOff] = useState(false)
  const onSquareUnavailable = useCallback(() => setSquareOff(true), [])

  return (
    <>
      <PageHeader
        title="Data"
        description="Your numbers come from files you upload. Each upload replaces the picture of your shop with a fresh one, and nothing is shared outside your account."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <UploadCard
          business={business}
          kind="sales"
          icon="curve"
          title="Sales history"
          body="A file with product, date, price and units sold. Each product then gets a measured price elasticity and a demand forecast."
          report={measured.reports.sales}
          onUploaded={onUploaded}
        />
        <UploadCard
          business={business}
          kind="inventory"
          icon="box"
          title="Stock levels"
          body="Product, date and units on hand. This adds warnings for items about to run out or sitting too long."
          report={measured.reports.inventory}
          onUploaded={onUploaded}
        />
      </div>

      <UploadHistory businessId={business.id} refreshKey={measured.reports} />

      <section aria-labelledby="connections-heading" className="mt-10">
        <h2 id="connections-heading" className="font-serif text-2xl">
          Connections
        </h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-stone-600">
          {squareOff
            ? 'Today, data gets in by CSV file. Live connections to your till or shop are not set up yet, so the cards marked soon cannot be connected.'
            : 'Connect Square once and your item sales sync in by themselves. The others are coming soon; CSV files work for any till.'}
        </p>
        <ul role="list" className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {squareOff ? (
            <Connection icon="grid" name="Square" status="soon" body="Sync sales from your Square point of sale." />
          ) : (
            <SquareConnection business={business} onUploaded={onUploaded} onUnavailable={onSquareUnavailable} />
          )}
          <Connection icon="store" name="Shopify" status="soon" body="Sync orders and prices from your online store." />
          <Connection icon="store" name="Clover" status="soon" body="Sync sales from your Clover point of sale." />
          <Connection icon="layers" name="Stripe" status="soon" body="Sync payments and prices from Stripe." />
          <Connection icon="file" name="CSV upload" status="available" body="Available now. Use the upload cards above." />
        </ul>
      </section>
    </>
  )
}

function Connection({ icon, name, status, body }: { icon: IconName; name: string; status: 'soon' | 'available'; body: string }) {
  const soon = status === 'soon'
  return (
    <li className={`rounded-2xl border p-5 ${soon ? 'border-dashed border-stone-300 bg-stone-50' : 'border-stone-200 bg-white'}`}>
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-100 text-stone-800">
          <Icon name={icon} className="h-5 w-5" />
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${
            soon ? 'bg-stone-100 text-stone-700' : 'bg-green-50 text-green-800'
          }`}
        >
          {!soon && <Icon name="check" className="h-3.5 w-3.5" />}
          {soon ? 'Coming soon' : 'Available'}
        </span>
      </div>
      <h3 className="mt-3 font-semibold text-stone-900">{name}</h3>
      <p className="mt-1 text-sm leading-relaxed text-stone-700">{body}</p>
      {!soon && (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-stone-800">
          <Icon name="arrow-up" className="h-4 w-4" />
          Upload above
        </p>
      )}
    </li>
  )
}
