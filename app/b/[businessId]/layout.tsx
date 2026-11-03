'use client'

import { useParams } from 'next/navigation'
import type { ReactNode } from 'react'
import { BusinessProvider } from './business-context'
import { Shell } from './shell'

// One guard and one shell for every page under /b/<id>/. The id comes from the URL; the provider decides whether
// the signed-in user may open it.
export default function BusinessLayout({ children }: { children: ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>()
  return (
    <BusinessProvider businessId={businessId}>
      <Shell>{children}</Shell>
    </BusinessProvider>
  )
}
