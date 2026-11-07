import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { connectEnabled } from '@/lib/square/config'
import Shop from '../shop'

export const metadata = { title: 'Your shop | Meridian', robots: { index: false } }

// Hidden unless CONNECT_ENABLED is on. The flag is read at request time, never baked in at build.
export default async function ShopPage() {
  await connection()
  if (!connectEnabled()) notFound()
  return <Shop />
}
