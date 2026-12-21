import {
  addTrackingToParcel,
  fulfilAllLines,
  permissions,
  resolveTracking,
  restoreCancelledOrder,
  sameBoxChoices,
  undoDelivered,
  undoPacked,
  undoPackedLine,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { connectedCourierApp, fulfilRpcError } from '../services/order-fulfil.service'
import { trackNow } from '../services/track-now'
import { courierArgs } from './courier-args'
import { assertNotImported } from './imported-order'
import { lineSerialsInput, packSerials } from './serial-input'
import { trackingNumberInput } from './tracking-input'

/**
 * Undo buttons on the order page and the list's bulk pack, mounted on `orders` in one line
 * (router file-size sweep).
 */
export const orderUndoRoutes = {
  /** "Same box as #A" on Fulfil items: the same customer's other orders with a live parcel. */
  sameBoxChoices: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(({ context, input }) =>
      sameBoxChoices({ tx: context.tx, storeId: context.scope.storeId }, input.orderId),
    ),

  /**
   * Bulk "Mark as fulfilled" on the orders list: one order at a time, everything left packed
   * under the courier picked once for the selection, with this order's tracking number if typed.
   */
  fulfilAll: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        orderId: z.uuid(),
        courier: z.string().trim().min(1).max(60),
        trackingNumber: trackingNumberInput.optional(),
        trackingUrl: z
          .url({ protocol: /^https?$/ })
          .max(500)
          .optional(),
        notifyCustomer: z.boolean().optional(),
        /** Serial numbers scanned for the order's lines. */
        serials: lineSerialsInput.optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.orderId })
      const { trackingNumber, serials, ...rest } = input
      const args = await courierArgs(context)
      const { waybill, courier } = resolveTracking(input)
      // The courier picked for the selection, when it is a connected app: its poll follows.
      const providerId = waybill
        ? await connectedCourierApp(...args, courier ?? undefined)
        : undefined
      const packed = await fulfilAllLines(
        { tx: context.tx, storeId: context.scope.storeId },
        {
          ...rest,
          ...(trackingNumber ? { trackingNumber } : {}),
          providerId,
          serials: packSerials(context, serials),
        },
      ).catch(fulfilRpcError)
      if (waybill) await trackNow(...args, packed.shipmentId)
      return packed
    }),

  /** "Add tracking": a courier and tracking number for a parcel shipped without one. */
  addTracking: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        orderId: z.uuid(),
        /** The packed parcel; left out, the order's first one without tracking. */
        fulfillmentOrderId: z.uuid().optional(),
        courier: z.string().trim().max(60).optional(),
        // May be empty when the tracking link carries the AWB; core reads it from the link.
        trackingNumber: trackingNumberInput,
        // Shown as a link to the shopper and in emails: web links only.
        trackingUrl: z
          .url({ protocol: /^https?$/ })
          .max(500)
          .optional(),
        /** True: the shopper gets the shipped message (or the new tracking details). */
        notifyCustomer: z.boolean().optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.orderId })
      const args = await courierArgs(context)
      // A courier named by hand (or by its link) that is a connected app: its tracking poll follows.
      const providerId = await connectedCourierApp(
        ...args,
        resolveTracking(input).courier ?? undefined,
      )
      const added = await addTrackingToParcel(
        { tx: context.tx, storeId: context.scope.storeId },
        { ...input, providerId },
        context.session.user.email,
      ).catch(fulfilRpcError)
      await trackNow(...args, added.shipmentId)
      return added
    }),

  /** "Mark as not delivered": undo a "Mark as delivered" pressed by mistake. */
  markNotDelivered: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.id })
      const undone = await undoDelivered(
        { tx: context.tx, storeId: context.scope.storeId },
        input.id,
        context.session.user.email,
      )
      return { undone }
    }),

  /** "Mark as not shipped": packed items back to To ship when no courier booking is live. */
  markNotShipped: can(permissions.ORDERS_FULFIL)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.id })
      const r = await undoPacked(
        { tx: context.tx, storeId: context.scope.storeId },
        input.id,
        context.session.user.email,
      )
      if (r.undone) return r
      throw new ORPCError('BAD_REQUEST', { message: NOT_SHIPPED_REFUSED[r.reason] })
    }),

  /** Fulfilled card › a line's ⋯ › "Mark as unfulfilled": that line only (owner, 22 Nov 2026). */
  markLineNotShipped: can(permissions.ORDERS_FULFIL)
    .input(z.object({ id: z.uuid(), lineId: z.guid() }))
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.id })
      const r = await undoPackedLine(
        { tx: context.tx, storeId: context.scope.storeId },
        input.id,
        input.lineId,
        context.session.user.email,
      )
      if (r.undone) return r
      throw new ORPCError('BAD_REQUEST', { message: NOT_SHIPPED_REFUSED[r.reason] })
    }),

  /** "Restore order": a cancel pressed by mistake; refused once money went back. */
  restore: can(permissions.ORDERS_CANCEL)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.id })
      const r = await restoreCancelledOrder(
        { tx: context.tx, storeId: context.scope.storeId },
        input.id,
        context.session.user.email,
      )
      if (r.restored) return r
      throw new ORPCError('BAD_REQUEST', { message: RESTORE_REFUSED[r.reason] })
    }),
}

const RESTORE_REFUSED = {
  not_cancelled: 'This order is not cancelled.',
  refunded:
    'Money was refunded on this order, so it cannot be restored. Create a new order instead.',
  credit_returned:
    'Store credit went back to the customer when it was cancelled, so it cannot be restored. Create a new order instead.',
} as const

const NOT_SHIPPED_REFUSED = {
  not_packed: 'Nothing on this order is packed.',
  live_shipment: 'A courier booking is still live. Cancel the shipment first.',
  delivered: 'This order is marked delivered. Mark it as not delivered first.',
} as const
