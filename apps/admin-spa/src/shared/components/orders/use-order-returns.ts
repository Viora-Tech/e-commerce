'use client'

import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import type { OrderDetail } from './order-detail-types'

export type OrderReturns = NonNullable<Awaited<ReturnType<typeof api.returns.forOrder>>>
export type OrderReturn = OrderReturns['returns'][number]

/**
 * One read of the order's returns for the page: the Returns card and the notes under the products
 * share it. It asks again whenever the page's order refreshes (marked delivered, a new return).
 */
export function useOrderReturns(order: OrderDetail) {
  return useLoad(() => api.returns.forOrder({ orderId: order.id }), [order])
}
