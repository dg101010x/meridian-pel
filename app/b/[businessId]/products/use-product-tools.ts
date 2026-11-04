'use client'

// What a product page needs from the server: the price history behind a plan, and answers to free-text "Why?"
// questions. Same calls the dashboard makes, under the signed-in user's row-level security.

import { useCallback } from 'react'
import type { HistoryRow } from '@/lib/stats/price-history'
import { supabase } from '@/lib/supabase'

export function useProductTools(businessId: string) {
  const loadHistory = useCallback(
    async (product: string): Promise<HistoryRow[]> => {
      const pattern = product.replace(/[\\%_]/g, '\\$&') // match the product name literally, whatever its case
      const { data, error } = await supabase
        .from('sales_observations')
        .select('observed_on,price,units')
        .eq('business_id', businessId)
        .ilike('product', pattern)
        .order('observed_on', { ascending: true })
        .range(0, 1999)
      if (error) throw new Error(error.message)
      return (data ?? []).map((r) => ({ observed_on: r.observed_on as string, price: Number(r.price), units: Number(r.units) }))
    },
    [businessId],
  )

  const ask = useCallback(
    async (product: string, question: string): Promise<string> => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('signed out')
      const res = await fetch('/api/why', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ businessId, product, question }),
      })
      const body = (await res.json().catch(() => null)) as { answer?: unknown } | null
      if (!res.ok || typeof body?.answer !== 'string') throw new Error('no answer')
      return body.answer
    },
    [businessId],
  )

  return { loadHistory, ask }
}
