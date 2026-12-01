'use client'

import { useEffect, useState } from 'react'
import { api } from '@/lib/api-client'

const LOOKUP_DELAY_MS = 300

/** The market a draft's country sells under, its unsold lines and the store's selling countries. */
export type DraftMarketInfo = Awaited<ReturnType<typeof api.orders.draftMarket>>

/**
 * The market the draft's shipping country falls in, worked out on the server the way the
 * storefront picks one (`orders.draftMarket`), a moment after the country or the products
 * change. Null until the first answer.
 */
export function useDraftMarket(
  countryCode: string,
  variantIds: readonly string[],
): DraftMarketInfo | null {
  const [info, setInfo] = useState<DraftMarketInfo | null>(null)
  const request = { countryCode, variantIds: [...new Set(variantIds.filter(Boolean))].sort() }
  const key = JSON.stringify(request)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the request's content; the object itself changes on every render.
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      api.orders
        .draftMarket(request)
        .then((r) => live && setInfo(r))
        .catch(() => undefined)
    }, LOOKUP_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key])

  // An answer for another country is not shown as this one's.
  return info && info.country === countryCode ? info : null
}
