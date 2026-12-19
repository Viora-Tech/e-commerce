import { fulfillmentOrderLine, order, orderLine, shipment } from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { BalanceDue, CommerceError } from '../errors'
import { assertPackSerials, type PackSerials, recordPackedSerials } from '../serials/pack'
import { assertSameBox, joinSameBox } from '../shipping/shared-parcel'
import { LINK_WITHOUT_NUMBER, resolveTracking } from '../shipping/tracking-numbers'
import { assertNotHeld } from './fulfillment-hold'
import {
  ensureFulfillmentOrders,
  type PackPick,
  packFulfillmentOrderLines,
} from './fulfillment-orders'
import { packingSnapshot } from './profit-parcels'
import { recomputeOrderStatuses } from './recompute'
import { assertWaybillFree, TrackingNumberTaken } from './waybill-owner'

export type FulfilLineInput = { lineId: string; quantity: number }

export type FulfilOrderInput = {
  orderId: string
  lines: FulfilLineInput[]
  /** Courier name typed by the merchant when the parcel is not booked through a plugin. */
  courier?: string | undefined
  /**
   * The connected courier app the AWB was booked in, from its own panel (owner, 11 Nov 2026).
   * The shipment is saved under that app, so its tracking poll and webhooks update it.
   */
  providerId?: string | undefined
  trackingNumber?: string | undefined
  trackingUrl?: string | undefined
  /** False: no "order shipped" message to the shopper (the merchant's "Notify customer"). */
  notifyCustomer?: boolean | undefined
  /**
   * "Same box as #A": the shipment of the same customer's other order these units went out in.
   * No shipment of this order's own is written; it rides on that one (shipping/shared-parcel.ts).
   * The courier and tracking fields are ignored.
   */
  sameBoxAs?: string | undefined
  /** Serial numbers scanned for the lines (docs/design/serial-numbers.md); always optional. */
  serials?: PackSerials | undefined
}

export type FulfilOrderResult = {
  orderId: string
  /** True once every line is packed, which is when the fulfilment status becomes "fulfilled". */
  complete: boolean
  fulfilledLines: number
  shipmentId: string | null
}

export class NothingToFulfil extends CommerceError {
  constructor(orderId: string, storeId?: string) {
    super('NOTHING_TO_FULFIL', `Order ${orderId} has nothing left to pack`, { storeId })
  }
}

export class FulfilTooMany extends CommerceError {
  constructor(lineId: string, storeId?: string) {
    super('FULFIL_TOO_MANY', `You cannot pack more of line ${lineId} than was ordered`, { storeId })
  }
}

export class OrderNotFulfillable extends CommerceError {
  constructor(orderId: string, status: string, storeId?: string) {
    super('ORDER_NOT_FULFILLABLE', `Order ${orderId} is ${status} and cannot be packed`, {
      storeId,
    })
  }
}

export class TrackingLinkUnreadable extends CommerceError {
  constructor(storeId?: string) {
    super('TRACKING_LINK_UNREADABLE', LINK_WITHOUT_NUMBER, { storeId })
  }
}

const MANUAL_PROVIDER = 'manual'

/** Drafts hold no stock and cancelled orders gave theirs back: neither can ship. */
const UNFULFILLABLE = new Set(['draft', 'cancelled'])

/**
 * Lock the order and its lines for the rest of the transaction, so a second
 * pack or a cancel running at the same time waits and then sees this one's
 * result instead of moving the same stock twice. An order older than parcels
 * gets them first, from what was packed before this call moves anything.
 */
async function lockOrder(ctx: StoreContext, orderId: string) {
  await ensureFulfillmentOrders(ctx, orderId)
  const [o] = await ctx.tx
    .select({
      id: order.id,
      status: order.status,
      balanceDuePaise: order.balanceDuePaise,
      balancePaidAt: order.balancePaidAt,
      depositPaise: order.depositPaise,
    })
    .from(order)
    .where(eq(order.id, orderId))
    .for('update')
  const lines = await ctx.tx
    .select()
    .from(orderLine)
    .where(eq(orderLine.orderId, orderId))
    .for('update')
  return { o, lines }
}

/**
 * A deposit-mode pre-order with money still owed blocks fulfilment until the balance is paid.
 * A balance an order edit left on an order without a deposit (`deposit_paise` null) does not:
 * the merchant asked for the extra and decides whether to ship first, as on Shopify.
 */
function assertNoBalanceDue(
  ctx: StoreContext,
  orderId: string,
  o:
    | { balanceDuePaise: number | null; balancePaidAt: Date | null; depositPaise: number | null }
    | undefined,
): void {
  if (o && o.depositPaise !== null && (o.balanceDuePaise ?? 0) > 0 && !o.balancePaidAt) {
    throw new BalanceDue(orderId, o.balanceDuePaise ?? 0, ctx.storeId)
  }
}

/**
 * Mark every unpacked unit of an order as packed and take it out of stock.
 * Used when the whole order ships at once (a courier booking, or the merchant
 * setting the status to fulfilled). Running it again moves nothing.
 */
export async function fulfilRemainingLines(
  ctx: StoreContext,
  orderId: string,
  opts: {
    /** False: no "order shipped" message to the shopper (an automation's choice). */
    notifyCustomer?: boolean | undefined
    serials?: PackSerials | undefined
  } = {},
): Promise<void> {
  const { o, lines } = await lockOrder(ctx, orderId)
  if (!o || UNFULFILLABLE.has(o.status)) return
  assertNoBalanceDue(ctx, orderId, o)
  const picks: PackPick[] = []
  for (const line of lines) {
    const remaining = line.quantity - line.fulfilledQuantity
    if (remaining <= 0) continue
    await ctx.tx
      .update(orderLine)
      .set({ fulfilledQuantity: line.quantity })
      .where(eq(orderLine.id, line.id))
    // Gift cards are vouchers: nothing leaves a shelf.
    if (!line.giftCard) {
      picks.push({ orderLineId: line.id, variantId: line.variantId, quantity: remaining })
    }
  }
  await packFulfillmentOrderLines(ctx, orderId, picks)
  await recordPackedSerials(ctx, orderId, opts.serials)
  await recomputeOrderStatuses(ctx, orderId, opts)
}

/**
 * Mark every unpacked unit of one parcel as packed and take it out of stock at that parcel's
 * location: a courier booking for that parcel alone, when the order ships in several. The
 * order's other parcels are left as they are. Running it again moves nothing.
 */
export async function fulfilParcelLines(
  ctx: StoreContext,
  orderId: string,
  fulfillmentOrderId: string,
  serials?: PackSerials | undefined,
): Promise<void> {
  const { o, lines } = await lockOrder(ctx, orderId)
  if (!o || UNFULFILLABLE.has(o.status)) return
  assertNoBalanceDue(ctx, orderId, o)
  const units = await ctx.tx
    .select({
      orderLineId: fulfillmentOrderLine.orderLineId,
      quantity: fulfillmentOrderLine.quantity,
      fulfilledQuantity: fulfillmentOrderLine.fulfilledQuantity,
    })
    .from(fulfillmentOrderLine)
    .where(eq(fulfillmentOrderLine.fulfillmentOrderId, fulfillmentOrderId))
  const byId = new Map(lines.map((l) => [l.id, l]))
  const picks: PackPick[] = []
  for (const unit of units) {
    const line = byId.get(unit.orderLineId)
    if (!line) continue
    const take = Math.min(
      unit.quantity - unit.fulfilledQuantity,
      line.quantity - line.fulfilledQuantity,
    )
    if (take <= 0) continue
    await ctx.tx
      .update(orderLine)
      .set({ fulfilledQuantity: sql`${orderLine.fulfilledQuantity} + ${take}` })
      .where(eq(orderLine.id, line.id))
    if (!line.giftCard) {
      picks.push({ orderLineId: line.id, variantId: line.variantId, quantity: take })
    }
  }
  await packFulfillmentOrderLines(ctx, orderId, picks, fulfillmentOrderId)
  await recordPackedSerials(ctx, orderId, serials, fulfillmentOrderId)
  await recomputeOrderStatuses(ctx, orderId)
}

/**
 * Pack some or all of an order by hand: the merchant picks lines and
 * quantities, optionally with a courier and tracking number. Booking through a
 * shipping plugin is a separate path (`bookShipment`); this one records what
 * the merchant did themselves, so the only side effects are in the database.
 *
 * Must run inside `withStore`. Marking the order fulfilled is left to the
 * caller's notification step so the shopper is told once, not per line.
 */
export async function fulfilOrderLines(
  ctx: StoreContext,
  input: FulfilOrderInput,
): Promise<FulfilOrderResult> {
  const { o, lines } = await lockOrder(ctx, input.orderId)
  if (o && UNFULFILLABLE.has(o.status)) {
    throw new OrderNotFulfillable(input.orderId, o.status, ctx.storeId)
  }
  assertNoBalanceDue(ctx, input.orderId, o)
  // A held order packs nothing by hand either, not only through a courier booking (#1011).
  await assertNotHeld(ctx, input.orderId)
  const byId = new Map(lines.map((l) => [l.id, l]))
  const box = input.sameBoxAs ? await assertSameBox(ctx, input.orderId, input.sameBoxAs) : null
  // A link pasted in either box: its AWB, with the link kept (#2488, #2614).
  const tracking = resolveTracking(input)
  if (!box && tracking.unreadableLink) throw new TrackingLinkUnreadable(ctx.storeId)
  const waybill = box ? undefined : tracking.waybill
  const provider = input.providerId?.trim() || tracking.courier || MANUAL_PROVIDER
  // Another order's AWB is refused, never taken over (#2462/#2464, 15 Nov 2026).
  if (waybill) await assertWaybillFree(ctx, { provider, waybill, orderId: input.orderId })

  const wanted = input.lines.filter((l) => l.quantity > 0)
  if (wanted.length === 0) throw new NothingToFulfil(input.orderId, ctx.storeId)

  /* Summed per line, so the same line listed twice cannot pack past its quantity. */
  const packing = new Map<string, number>()
  for (const pick of wanted) {
    const line = byId.get(pick.lineId)
    if (!line) throw new FulfilTooMany(pick.lineId, ctx.storeId)
    const total = (packing.get(pick.lineId) ?? 0) + pick.quantity
    if (line.fulfilledQuantity + total > line.quantity) {
      throw new FulfilTooMany(pick.lineId, ctx.storeId)
    }
    packing.set(pick.lineId, total)
  }
  await assertPackSerials(ctx, input.orderId, input.serials, { packing, onlyNew: true })

  const picks: PackPick[] = []
  for (const pick of wanted) {
    await ctx.tx
      .update(orderLine)
      .set({ fulfilledQuantity: sql`${orderLine.fulfilledQuantity} + ${pick.quantity}` })
      .where(and(eq(orderLine.id, pick.lineId), eq(orderLine.orderId, input.orderId)))
    const line = byId.get(pick.lineId)
    if (line && !line.giftCard) {
      picks.push({ orderLineId: line.id, variantId: line.variantId, quantity: pick.quantity })
    }
  }
  const packed = await packFulfillmentOrderLines(ctx, input.orderId, picks)
  await recordPackedSerials(ctx, input.orderId, input.serials)
  // A parcel booked by hand carries the one parcel its units came out of, when there is one.
  const parcels = [...new Set(packed.map((p) => p.fulfillmentOrderId))]
  const fulfillmentOrderId = parcels.length === 1 ? (parcels[0] ?? null) : null

  const after = await ctx.tx.select().from(orderLine).where(eq(orderLine.orderId, input.orderId))
  const complete = after.every((l) => l.fulfilledQuantity >= l.quantity)

  let shipmentId: string | null = box?.shipmentId ?? null
  if (box) await joinSameBox(ctx, { orderId: input.orderId, box, fulfillmentOrderId })
  if (waybill) {
    /* One shipment row per waybill: this order re-packing under its own number updates it
       rather than creating a duplicate the tracking poller would fight over (another order's
       number was refused above). One closed by "Mark as not shipped" carries a parcel again. */
    const packing = await packingSnapshot(ctx.tx, picks)
    const [row] = await ctx.tx
      .insert(shipment)
      .values({
        storeId: ctx.storeId,
        orderId: input.orderId,
        fulfillmentOrderId,
        provider,
        waybill,
        status: 'created',
        trackingUrl: tracking.trackingUrl,
        ...packing,
      })
      .onConflictDoUpdate({
        target: [shipment.provider, shipment.waybill],
        set: {
          fulfillmentOrderId,
          status: sql`case when ${shipment.status} = 'cancelled' then 'created' else ${shipment.status} end`,
          updatedAt: new Date(),
        },
        // Never another order's row, even one written after the check above.
        setWhere: eq(shipment.orderId, input.orderId),
      })
      .returning({ id: shipment.id })
    if (!row) {
      await assertWaybillFree(ctx, { provider, waybill, orderId: input.orderId })
      throw new TrackingNumberTaken(waybill, ctx.storeId)
    }
    shipmentId = row.id
  }

  /* Packing moves only the fulfilment status; an unpaid (cash on delivery)
     order stays unpaid until the money is collected. */
  await recomputeOrderStatuses(ctx, input.orderId, { notifyCustomer: input.notifyCustomer })

  return {
    orderId: input.orderId,
    complete,
    fulfilledLines: wanted.length,
    shipmentId,
  }
}

/**
 * The orders list's bulk "Mark as fulfilled" (owner, 11 Nov 2026): every unpacked unit of one
 * order, under the courier picked once for the selection and this order's own tracking number
 * when one was typed. The same checks as the pack form (hold, balance due, cancelled); an order
 * with nothing left to pack is refused (`NothingToFulfil`).
 */
export async function fulfilAllLines(
  ctx: StoreContext,
  input: Omit<FulfilOrderInput, 'lines'>,
): Promise<FulfilOrderResult> {
  const lines = await ctx.tx
    .select({ id: orderLine.id, quantity: orderLine.quantity, packed: orderLine.fulfilledQuantity })
    .from(orderLine)
    .where(eq(orderLine.orderId, input.orderId))
  const left = lines
    .filter((l) => l.quantity > l.packed)
    .map((l) => ({ lineId: l.id, quantity: l.quantity - l.packed }))
  return fulfilOrderLines(ctx, { ...input, lines: left })
}
