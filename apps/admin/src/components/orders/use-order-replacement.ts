'use client'

import { useState } from 'react'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import type { OrderDetail } from './order-detail-types'

/** The order's replacement card data (`orders.replacement`). */
export type ReplacementView = NonNullable<Awaited<ReturnType<typeof api.orders.replacement>>>

/** The replacement entries of "More actions"; an undefined one is not offered. */
export type ReplacementActions = {
  onMark?: (() => void) | undefined
  onEdit?: (() => void) | undefined
  onRemove?: (() => void) | undefined
}

/**
 * One read of the order's replacement link for the page: the card, "More actions" and the two
 * dialogs share it. It asks again whenever the page's order refreshes (a save ends in one).
 */
export function useOrderReplacement(order: OrderDetail, canWrite: boolean) {
  // Hooks
  const {
    data: view,
    loading,
    failed,
  } = useLoad(() => api.orders.replacement({ orderId: order.id }), [order])
  const [dialog, setDialog] = useState<'details' | 'remove' | null>(null)

  // Render logic
  const placed = order.status !== 'cancelled' && !order.isTest
  const openDetails = () => setDialog('details')
  const actions: ReplacementActions = {
    onMark: canWrite && placed && !view && !loading && !failed ? openDetails : undefined,
    onEdit: canWrite && view ? openDetails : undefined,
    // A link that comes from a return's exchange has nothing saved to remove.
    onRemove: canWrite && view?.link.source === 'saved' ? () => setDialog('remove') : undefined,
  }
  return { view, actions, dialog, close: () => setDialog(null) }
}
