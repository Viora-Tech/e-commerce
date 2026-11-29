/** The order page's Conversion card: the shopper's sessions before the order. Mounted on `orders`. */
import { orderSessions, permissions } from '@commerce/core'
import { z } from 'zod'
import { can } from '../procedures'

export const orderConversionRoutes = {
  /**
   * "3 sessions over 15 days" and where the first one came from, counted from the anonymous
   * visitor id the order kept. Null for orders placed before 29 Nov 2026 or without consent.
   */
  sessions: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(({ context, input }) =>
      orderSessions({ storeId: context.scope.storeId, tx: context.tx }, input.orderId),
    ),
}
