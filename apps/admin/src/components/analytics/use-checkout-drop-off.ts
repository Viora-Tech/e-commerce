'use client'

import type { AddressStepStops, CheckoutFunnel } from '@commerce/core'
import { useEffect, useState } from 'react'
import { type RangeState, toHomeRange } from '@/lib/analytics-range'
import { api } from '@/lib/api-client'

export type CheckoutDropOffData = { funnel: CheckoutFunnel; addressStops: AddressStepStops }

/**
 * Checkout drop-off for the page's range (`analytics.checkoutDropOff`): checkouts opened, then
 * contact entered, shipping chosen, payment started and paid, and where shoppers stopped on the
 * address step. Null while it loads or when it failed; the card then shows its empty text.
 */
export function useCheckoutDropOff(range: RangeState): CheckoutDropOffData | null {
  const [funnel, setFunnel] = useState<CheckoutDropOffData | null>(null)
  const { from, to } = toHomeRange(range)

  useEffect(() => {
    let live = true
    setFunnel(null)
    api.analytics
      .checkoutDropOff({ range: { key: 'custom', from, to } })
      .then((next) => {
        if (live) setFunnel(next)
      })
      .catch(() => {
        if (live) setFunnel(null)
      })
    return () => {
      live = false
    }
  }, [from, to])

  return funnel
}
