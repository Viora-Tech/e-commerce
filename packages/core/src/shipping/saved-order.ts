/** SOURCE OF TRUTH: bookWithMemory, cancelSavedOrders, savedCourierOrdersFor — WHAT: remembers the orders a courier saved but was not paid for (`courier_saved_order`), hands a booking the ones of its own parcel, and takes them back when the order is cancelled here / WHY: ShipGlobal saves an order before it takes the money; with an empty wallet the next try must finish that order, not add a second one (live shop, 21 Dec 2026) / WHERE: `createShipmentForOrder` (every way to book goes through it), the worker's order push job, `shipments.prepare` for the Create shipment page */
import {
  commitBeside,
  courierSavedOrder,
  fulfillmentOrder,
  order,
  orderNote,
  shipment,
} from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  type SavedCourierOrder,
  type SavedOrderMemory,
  type ShippingProvider,
} from '@commerce/shipping'
import { and, eq, exists, inArray, ne, notExists, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { rememberHeldOrder } from './held-order'

/** Saved orders the worker takes back per store and run. */
const CANCEL_BATCH = 25

/** The number is on a shipment of this order (booked here, or typed in by hand): not waiting. */
const shipped = (ctx: StoreContext) =>
  ctx.tx
    .select({ one: sql`1` })
    .from(shipment)
    .where(
      and(
        eq(shipment.orderId, courierSavedOrder.orderId),
        eq(shipment.waybill, courierSavedOrder.number),
      ),
    )

/** The row's parcel can still ship on its own, so only its own booking may use the row. */
const parcelIsLive = (ctx: StoreContext) =>
  exists(
    ctx.tx
      .select({ one: sql`1` })
      .from(fulfillmentOrder)
      .where(
        and(
          eq(fulfillmentOrder.id, courierSavedOrder.fulfillmentOrderId),
          ne(fulfillmentOrder.status, 'cancelled'),
        ),
      ),
  )

export type SavedOrderRow = {
  orderId: string
  /** Its parcel; null when that parcel is gone (joined, split again) or it was a whole order. */
  fulfillmentOrderId: string | null
  provider: string
  number: string
  payment: 'unpaid' | 'unclear' | 'asked' | 'left'
  details: string
}

/** Orders couriers saved for these orders and were not paid for yet. */
export async function savedCourierOrdersFor(
  ctx: StoreContext,
  orderIds: readonly string[],
): Promise<SavedOrderRow[]> {
  if (orderIds.length === 0) return []
  const rows = await ctx.tx
    .select({
      orderId: courierSavedOrder.orderId,
      fulfillmentOrderId: courierSavedOrder.fulfillmentOrderId,
      provider: courierSavedOrder.provider,
      number: courierSavedOrder.number,
      payment: courierSavedOrder.payment,
      details: courierSavedOrder.details,
      live: sql<boolean>`${parcelIsLive(ctx)}`,
    })
    .from(courierSavedOrder)
    .where(and(inArray(courierSavedOrder.orderId, [...orderIds]), notExists(shipped(ctx))))
    .orderBy(courierSavedOrder.createdAt)
  return rows.map(({ live, ...r }) => ({
    ...r,
    fulfillmentOrderId: live ? r.fulfillmentOrderId : null,
  }))
}

/** An order cancelled here is never paid for at the courier. */
class SavedOrderOfCancelledOrder extends CommerceError {
  constructor(number: string, courier: string, storeId?: string) {
    super(
      'SAVED_ORDER_CANCELLED',
      `This order is cancelled, so ${number} at ${courier} was not paid for and no shipment was made.`,
      { storeId },
    )
  }
}

/**
 * What a booking with this courier remembers and starts from; empty for a courier that books in
 * one step. `parcelId` null books the whole order, so every saved order of it counts. Another
 * live parcel's saved order is never handed over: it holds that parcel's things.
 *
 * Saving goes through `commitBeside`: the booking's own transaction rolls back when it fails,
 * and by then the courier has the order. It is committed before the order's lock is let go, so a
 * second click waiting on that lock always finds it.
 */
async function savedOrderMemory(
  ctx: StoreContext,
  provider: ShippingProvider,
  at: { orderId: string; orderStatus: string; parcelId: string | null },
): Promise<SavedOrderMemory> {
  if (!provider.cancelSavedOrder) return {}
  const rows = (await savedCourierOrdersFor(ctx, [at.orderId])).filter(
    (r) =>
      r.provider === provider.id &&
      (at.parcelId === null ||
        r.fulfillmentOrderId === null ||
        r.fulfillmentOrderId === at.parcelId),
  )
  const [first] = rows
  if (first && at.orderStatus === 'cancelled') {
    throw new SavedOrderOfCancelledOrder(first.number, provider.label, ctx.storeId)
  }
  const beside = async (write: Parameters<typeof commitBeside>[1], number: string) => {
    try {
      await commitBeside(ctx.tx, write)
    } catch (error) {
      // The courier already has it: the booking goes on, and the log says what was not kept.
      logger.error('could not remember a saved courier order', {
        storeId: ctx.storeId,
        orderId: at.orderId,
        provider: provider.id,
        number,
        error,
      })
    }
  }
  return {
    savedOrders: rows.map(
      (r): SavedCourierOrder => ({
        number: r.number,
        details: r.details,
        payment: r.payment === 'left' ? 'unclear' : r.payment,
      }),
    ),
    saveOrder: ({ number, details, payment }) =>
      beside(async (tx) => {
        await tx
          .insert(courierSavedOrder)
          .values({
            storeId: ctx.storeId,
            orderId: at.orderId,
            fulfillmentOrderId: at.parcelId,
            provider: provider.id,
            number,
            details,
            payment,
          })
          .onConflictDoUpdate({
            target: [
              courierSavedOrder.orderId,
              courierSavedOrder.provider,
              courierSavedOrder.number,
            ],
            set: { details, payment, updatedAt: new Date() },
          })
      }, number),
    forgetOrder: (number) =>
      beside(async (tx) => {
        await tx.delete(courierSavedOrder).where(savedAs(at.orderId, provider.id, number))
      }, number),
  }
}

const savedAs = (orderId: string, providerId: string, number: string) =>
  and(
    eq(courierSavedOrder.orderId, orderId),
    eq(courierSavedOrder.provider, providerId),
    eq(courierSavedOrder.number, number),
  )

/**
 * `provider.createShipment` with the courier's memory of this parcel. Once booked the shipment is
 * the record: the saved order is forgotten in the booking's own transaction, so when that still
 * rolls back it stays remembered (as `unclear`, since its label may be paid).
 */
export async function bookWithMemory(
  ctx: StoreContext,
  provider: ShippingProvider,
  orderStatus: string,
  parcelId: string | null,
  input: CreateShipmentInput,
): Promise<CreateShipmentResult> {
  const { orderId } = input
  const memory = await savedOrderMemory(ctx, provider, { orderId, orderStatus, parcelId })
  try {
    const result = await provider.createShipment({ ...input, ...memory })
    if (provider.cancelSavedOrder) {
      await ctx.tx
        .delete(courierSavedOrder)
        .where(savedAs(orderId, provider.id, result.providerRef))
    }
    return result
  } catch (error) {
    // Left in the courier's panel unbooked: booking again books that one (`courier_order`).
    if (error instanceof CourierError && error.held && input.keepUnbookedOnFailure) {
      rememberHeldOrder(ctx, provider.id, orderId, error.held)
    }
    // Its field names go to the log too, for support (no values, nothing about the shopper).
    if (error instanceof CourierError && error.detail?.code === 'no_number') {
      logger.warn('courier took an order but sent back no tracking number', {
        storeId: ctx.storeId,
        orderId,
        provider: provider.id,
        ...error.detail,
      })
    }
    throw error
  }
}

/**
 * Orders cancelled here whose courier still holds a saved, unpaid order: cancel it there, so
 * nobody pays for it later. A refusal, or one paid at the courier, is written on the order for
 * staff and not tried again; a courier that did not answer is asked again next run.
 */
export async function cancelSavedOrders(
  ctx: StoreContext,
  providers: readonly ShippingProvider[],
): Promise<{ cancelled: number; left: number }> {
  const rows = await ctx.tx
    .select({
      id: courierSavedOrder.id,
      orderId: courierSavedOrder.orderId,
      provider: courierSavedOrder.provider,
      number: courierSavedOrder.number,
      details: courierSavedOrder.details,
      payment: courierSavedOrder.payment,
    })
    .from(courierSavedOrder)
    .innerJoin(order, eq(order.id, courierSavedOrder.orderId))
    .where(
      and(
        eq(order.status, 'cancelled'),
        ne(courierSavedOrder.payment, 'left'),
        notExists(shipped(ctx)),
      ),
    )
    .limit(CANCEL_BATCH)
  let cancelled = 0
  let left = 0
  for (const { id, orderId, provider: providerId, payment, ...saved } of rows) {
    const provider = providers.find((p) => p.id === providerId)
    if (!provider?.cancelSavedOrder || payment === 'left') continue
    let outcome: 'cancelled' | 'paid' | 'refused'
    try {
      outcome = await provider.cancelSavedOrder({ ...saved, payment })
    } catch (error) {
      if (!(error instanceof CourierError) || error.kind !== 'rejected') continue
      outcome = 'refused'
    }
    if (outcome === 'cancelled') {
      await ctx.tx.delete(courierSavedOrder).where(eq(courierSavedOrder.id, id))
      cancelled += 1
    } else {
      await ctx.tx
        .update(courierSavedOrder)
        .set({ payment: 'left', updatedAt: new Date() })
        .where(eq(courierSavedOrder.id, id))
      left += 1
    }
    const label = provider.label
    await ctx.tx.insert(orderNote).values({
      storeId: ctx.storeId,
      orderId,
      body: {
        cancelled: `${label} had this order saved as ${saved.number}. It was cancelled there too.`,
        paid: `${label} has this order as ${saved.number} and it is paid there. If it should not ship, cancel it on ${label}.`,
        refused: `${label} still has this order saved as ${saved.number} and did not cancel it. Cancel it on ${label}.`,
      }[outcome],
    })
  }
  return { cancelled, left }
}
