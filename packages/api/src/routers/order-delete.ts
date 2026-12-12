/** "Delete order" on the order page and the orders list row ⋯ (owner, 12 Dec 2026). Mounted on `orders`. */
import {
  CommerceError,
  deletedOrderLabel,
  deleteOrder,
  OrderNotDeletable,
  permissions,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'

export const orderDeleteRoutes = {
  /**
   * Delete a cancelled, archived or test order for good, with every row hanging off it; the
   * merchant types the order number back. Refused while a GST invoice stands. Owner-only
   * (`orders.delete`). Stock is not changed.
   */
  deleteOrder: can(permissions.ORDERS_DELETE)
    .input(z.object({ id: z.uuid(), confirmNumber: z.number().int().min(0) }))
    .handler(async ({ context, input }) => {
      const ctx = { storeId: context.scope.storeId, tx: context.tx }
      try {
        const gone = await deleteOrder(ctx, {
          orderId: input.id,
          confirmNumber: input.confirmNumber,
        })
        // The order row is gone: the store-level activity row carries what it was.
        context.activity.note({
          resourceId: gone.id,
          label: deletedOrderLabel(gone),
          before: {
            number: gone.number,
            status: gone.status,
            totalPaise: gone.totalPaise,
            email: gone.email,
          },
          after: {},
        })
        return { deleted: true as const, number: gone.number }
      } catch (err) {
        if (err instanceof OrderNotDeletable) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        if (err instanceof CommerceError && err.code === 'NOT_FOUND') {
          throw new ORPCError('NOT_FOUND', { message: 'Order not found' })
        }
        throw err
      }
    }),
}
