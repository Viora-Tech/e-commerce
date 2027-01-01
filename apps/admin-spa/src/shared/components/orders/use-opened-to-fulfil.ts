'use client'

import { useEffect } from 'react'
import { useRouter, useSearchParams } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { type OrderDetail, unfulfilledLines } from './order-detail-types'

/** `?fulfil=1`: the orders list's "Mark as fulfilled" lands on the open pack form. */
export function useOpenedToFulfil(order: OrderDetail) {
  const asked = useSearchParams()
  const router = useRouter()
  useEffect(() => {
    if (asked.get('fulfil') !== '1') return
    // Packed already (its booking was cancelled): book it again or type its tracking.
    if (unfulfilledLines(order).length === 0) {
      router.replace(routes.orders.ship(order.id))
      return
    }
    document.getElementById('fulfil-items')?.scrollIntoView({ block: 'start' })
  }, [asked, order, router])
}
