/** SOURCE OF TRUTH: cancelShipment, returnShipmentToBooked (refused for a courier that schedules its own pickup at booking: PickupScheduledByCourier), returnShipmentToSender, markShipmentCancelled, rebookableParcels, ShipmentNotCancellable — WHAT: every way out of a booked shipment: cancel the label before pickup (its items are always unpacked, owner 7 Dec 2026), take it off its pickup back to Booked, cancel after pickup so the courier brings it back (RTO), or record a cancel already made on the courier's own app before pickup (unpacked too); each names who did it / WHY: one place decides when each is allowed and what booking again carries; the owner's cancel cases (18 Nov 2026) */
import { orderNote, shipment, shipmentManifest, shipmentPickup } from '@commerce/db'
import type { ShippingProvider } from '@commerce/shipping'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { unpackFulfillmentOrder } from '../order/fulfillment-orders'
import { recomputeOrderStatuses } from '../order/recompute'
import { recordRtoForShipment } from '../returns/rto'
import { lockCourierRequest } from './courier-lock'
import { releaseSharedOrders, sharedOrdersOf } from './shared-parcel'
import { type CancelBlock, cancelBlock } from './shipment-state'
import type { ShipmentRow } from './shipments'

/**
 * The parcels of an order whose label was cancelled (or lost and reshipped) and not booked again
 * (null: a shipment from before parcels, which carried the whole order). A cancel unpacks its
 * units since 7 Dec 2026, so a new booking finds them unpacked anyway; this still matters for a
 * lost parcel sent again (`reshipLostShipment`, still packed) and for labels cancelled before
 * then with their items left packed: the new booking carries the packed units.
 */
export async function rebookableParcels(
  tx: StoreContext['tx'],
  orderId: string,
): Promise<Set<string | null>> {
  const rows = await tx
    .select({
      status: shipment.status,
      fulfillmentOrderId: shipment.fulfillmentOrderId,
      reshippedAt: shipment.reshippedAt,
    })
    .from(shipment)
    .where(eq(shipment.orderId, orderId))
  // A lost parcel already sent again books like a cancelled label (shipment-lost.ts).
  const dropped = (r: (typeof rows)[number]) =>
    r.status === 'cancelled' || (r.status === 'lost' && r.reshippedAt !== null)
  const live = new Set(
    rows.filter((r) => !dropped(r) && r.status !== 'rto').map((r) => r.fulfillmentOrderId),
  )
  return new Set(
    rows
      .filter((r) => dropped(r) && !live.has(r.fulfillmentOrderId))
      .map((r) => r.fulfillmentOrderId),
  )
}

/** A cancel the platform refuses before asking the courier; `block` says why (`CancelBlock`). */
export class ShipmentNotCancellable extends CommerceError {
  readonly block: CancelBlock
  constructor(block: CancelBlock, storeId?: string) {
    super('SHIPMENT_NOT_CANCELLABLE', CANCEL_BLOCK_MESSAGE[block], { storeId })
    this.block = block
  }
}

const CANCEL_BLOCK_MESSAGE: Record<CancelBlock, string> = {
  not_supported:
    'This courier does not take cancellations here. Cancel it on the courier’s own site.',
  cancelled: 'This shipment is already cancelled.',
  picked_up: 'The courier has already collected this parcel, so it can no longer be cancelled.',
  settled: 'This parcel was delivered or returned, so there is nothing to cancel.',
}

/**
 * Takes a shipment off its pickup and out of every manifest that lists it (our printed lists for
 * the pickup executive). The courier's pickup request stays: it simply finds one parcel fewer, so
 * the pickup's parcel count goes down by one (the Pickups list and the courier's expected count
 * stay true). True when the parcel was on a pickup or a manifest.
 */
async function leavePickup(
  ctx: StoreContext,
  row: { id: string; pickupId: string | null },
): Promise<boolean> {
  const manifests = await ctx.tx
    .update(shipmentManifest)
    .set({ shipmentIds: sql`array_remove(${shipmentManifest.shipmentIds}, ${row.id}::uuid)` })
    .where(
      and(
        eq(shipmentManifest.storeId, ctx.storeId),
        sql`${row.id}::uuid = any(${shipmentManifest.shipmentIds})`,
      ),
    )
    .returning({ id: shipmentManifest.id })
  if (row.pickupId) {
    await ctx.tx
      .update(shipmentPickup)
      .set({
        expectedPackageCount: sql`greatest(${shipmentPickup.expectedPackageCount} - 1, 0)`,
        updatedAt: new Date(),
      })
      .where(and(eq(shipmentPickup.id, row.pickupId), eq(shipmentPickup.storeId, ctx.storeId)))
  }
  return row.pickupId !== null || manifests.length > 0
}

/** A shipment that is not waiting on a pickup cannot go back to Booked. */
export class ShipmentNotOnPickup extends CommerceError {
  constructor(storeId?: string) {
    super('SHIPMENT_NOT_ON_PICKUP', 'This parcel is not on a pickup, so it is already in Booked.', {
      storeId,
    })
  }
}

/** A shipment in a state the asked-for way out does not fit; the message says why. */
export class ShipmentActionRefused extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('SHIPMENT_ACTION_REFUSED', message, { storeId })
  }
}

/**
 * "Move back to Booked" refused: the courier schedules its own pickup at booking (RapidShyp,
 * capability `pickup_at_booking`) and that pickup can't be undone over its API, so taking the
 * parcel off it here only changed our record while the courier still came (owner, 23 Nov 2026).
 */
export class PickupScheduledByCourier extends ShipmentActionRefused {
  constructor(courierLabel: string, storeId?: string) {
    super(
      `${courierLabel} schedules its own pickup when you book. To stop the pickup, cancel the shipment.`,
      storeId,
    )
  }
}

export type ReturnToBookedOptions = {
  author?: string | null | undefined
  /** The courier's name when it schedules its own pickup at booking: the move is refused. */
  pickupByCourier?: string | null | undefined
}

/**
 * "Move back to Booked": the label stays live with the courier, the parcel leaves its pickup and
 * manifest, so it can go on another day's pickup. Only while it is still at the store, and never
 * for a courier that schedules its own pickup at booking (`PickupScheduledByCourier`).
 */
export async function returnShipmentToBooked(
  ctx: StoreContext,
  shipmentId: string,
  options: ReturnToBookedOptions = {},
): Promise<ShipmentRow> {
  const [row] = await ctx.tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new Error('shipment not found')
  if (options.pickupByCourier)
    throw new PickupScheduledByCourier(options.pickupByCourier, ctx.storeId)
  const block = cancelBlock(row, { courierCancels: true })
  if (block) throw new ShipmentNotCancellable(block, ctx.storeId)
  // On a pickup, or only on a printed manifest (made from a list of parcels, no pickup).
  if (!(await leavePickup(ctx, row))) throw new ShipmentNotOnPickup(ctx.storeId)
  const [updated] = await ctx.tx
    .update(shipment)
    .set({ pickupId: null, updatedAt: new Date() })
    .where(eq(shipment.id, shipmentId))
    .returning()
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: row.orderId,
    body: `Took AWB ${row.waybill} off its pickup. It is back in Booked, ready for another pickup.`,
    author: options.author ?? null,
  })
  return updated ?? row
}

export type CancelShipmentOptions = {
  /** Staff email for the order timeline entry. */
  author?: string | null | undefined
  /** False when the courier app does not declare `cancel`. */
  courierCancels?: boolean | undefined
}

/**
 * The items of a cancelled label come out of the box: back to Unfulfilled (To ship) and back in
 * stock, every time (owner, 10 Nov and 7 Dec 2026: no "keep packed" cancel). A shipment from
 * before parcels carried the whole order, unless another label is still live. Orders packed in
 * the same box ("Same box as #A") come out of it too.
 */
async function unpackCancelled(
  ctx: StoreContext,
  row: { id: string; orderId: string; fulfillmentOrderId: string | null },
  author: string | null,
): Promise<void> {
  const othersLive =
    row.fulfillmentOrderId === null &&
    (
      await ctx.tx
        .select({ status: shipment.status })
        .from(shipment)
        .where(eq(shipment.orderId, row.orderId))
    ).some((s) => s.status !== 'cancelled' && s.status !== 'rto')
  if (!othersLive) await unpackFulfillmentOrder(ctx, row.orderId, row.fulfillmentOrderId)
  await recomputeOrderStatuses(ctx, row.orderId)
  await releaseSharedOrders(ctx, [row.id], author)
}

/**
 * Cancel a booked label with its courier, before the parcel leaves (`cancelBlock`), also from a
 * pickup or manifest (it leaves both). The parcel's units are unpacked (back to Unfulfilled and
 * back in stock, `unpackCancelled`). The order timeline says who cancelled which AWB.
 */
export async function cancelShipment(
  ctx: StoreContext,
  provider: ShippingProvider,
  shipmentId: string,
  options: CancelShipmentOptions = {},
): Promise<ShipmentRow> {
  const [row] = await ctx.tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new Error('shipment not found')
  const block = cancelBlock(row, { courierCancels: options.courierCancels ?? true })
  if (block) throw new ShipmentNotCancellable(block, ctx.storeId)
  // Most couriers cancel by waybill; RapidShyp's cancel_order wants its own
  // order id instead (stored as providerRef on create) - see
  // packages/shipping-rapidshyp/src/rapidshyp.ts. Shiprocket keeps its shipment id in
  // providerRef but cancels by AWB, so the row's own waybill goes along too.
  await provider.cancel(row.providerRef || row.waybill, {
    waybill: row.waybill,
    providerRef: row.providerRef,
  })
  await leavePickup(ctx, row)
  const [updated] = await ctx.tx
    .update(shipment)
    .set({ status: 'cancelled', pickupId: null, updatedAt: new Date() })
    .where(eq(shipment.id, shipmentId))
    .returning()
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: row.orderId,
    body: `Cancelled the ${provider.label} shipment (AWB ${row.waybill}). Its items are back in Unfulfilled and in stock.`,
    author: options.author ?? null,
  })
  await unpackCancelled(ctx, row, options.author ?? null)
  return updated ?? row
}

/** Picked up and on its way: a cancel now is a return to the store (RTO), not a cancel. */
const MOVING: ReadonlySet<string> = new Set(['picked_up', 'in_transit', 'out_for_delivery'])

/**
 * A courier whose API takes no return after pickup (no `rto_after_pickup`: RapidShyp,
 * Shiprocket and the rest). Its cancel would only be refused, or worse, so nothing is sent.
 */
export class CourierTakesNoRto extends ShipmentActionRefused {
  constructor(courierLabel: string, storeId?: string) {
    super(
      `${courierLabel} takes no return (RTO) request from here. Ask ${courierLabel} for an RTO in their panel.`,
      storeId,
    )
  }
}

/**
 * "Return to sender (RTO)": the courier already has the parcel, so the cancel goes to the
 * courier (Delhivery's Cancel Order API turns a cancel after pickup into a return) and the
 * shipment moves to Returned (RTO) at once, with the order's RTO task opened as a tracking RTO
 * scan would. Only for a courier declaring `rto_after_pickup` (`courierReturns`); for any other
 * it is refused before the courier is asked (`CourierTakesNoRto`, owner 12 Dec 2026). Pressed
 * twice at once, the courier is asked once and both presses get the returned parcel.
 */
export async function returnShipmentToSender(
  ctx: StoreContext,
  provider: ShippingProvider,
  shipmentId: string,
  options: {
    author?: string | null | undefined
    courierCancels?: boolean | undefined
    /** The courier declares `rto_after_pickup`; false refuses before the courier is asked. */
    courierReturns?: boolean | undefined
  } = {},
): Promise<ShipmentRow> {
  const read = () => ctx.tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  const [seen] = await read()
  await lockCourierRequest(ctx, `parcel:${shipmentId}`)
  const [row] = await read()
  if (!seen || !row) throw new Error('shipment not found')
  if (row.status === 'rto' && MOVING.has(seen.status)) return row
  if (!MOVING.has(row.status)) {
    throw new ShipmentActionRefused(
      'Only a parcel the courier has collected can be sent back. Cancel it instead.',
      ctx.storeId,
    )
  }
  if (options.courierCancels === false)
    throw new ShipmentNotCancellable('not_supported', ctx.storeId)
  if (options.courierReturns === false) throw new CourierTakesNoRto(provider.label, ctx.storeId)
  await provider.cancel(row.providerRef || row.waybill, {
    waybill: row.waybill,
    providerRef: row.providerRef,
  })
  const [updated] = await ctx.tx
    .update(shipment)
    .set({
      status: 'rto',
      // Decided: it leaves the failed-delivery list.
      ...(row.ndrStatus === 'pending' ? { ndrStatus: 'action_taken' as const } : {}),
      updatedAt: new Date(),
    })
    .where(eq(shipment.id, shipmentId))
    .returning()
  const moved = updated ?? row
  const carried = [
    { orderId: row.orderId, fulfillmentOrderId: row.fulfillmentOrderId },
    ...(await sharedOrdersOf(ctx, row.id)),
  ]
  for (const c of carried) {
    await recomputeOrderStatuses(ctx, c.orderId)
    await recordRtoForShipment(ctx, moved, c)
  }
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: row.orderId,
    body: `Asked ${provider.label} to send AWB ${row.waybill} back. It is in Returned (RTO).`,
    author: options.author ?? null,
  })
  return moved
}

/**
 * "Already cancelled on the courier's app": nothing is sent to the courier. The shipment is
 * marked cancelled, leaves its pickup and manifest, and its items are unpacked (back to
 * Unfulfilled and in stock, `unpackCancelled`), to be packed and booked again with any courier.
 * Only while the parcel is at the store (`created`): refused once the courier has collected it
 * (`cancelBlock` 'picked_up', as Cancel shipment), and for a parcel delivered or already back.
 */
export async function markShipmentCancelled(
  ctx: StoreContext,
  shipmentId: string,
  options: { author?: string | null | undefined; courierLabel?: string | undefined } = {},
): Promise<ShipmentRow> {
  const [row] = await ctx.tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new Error('shipment not found')
  // Same refusals as Cancel shipment: once the courier has the parcel it is a return (Send back /
  // RTO), never a cancel that puts its items back in stock (owner, 7 Dec 2026).
  const block = cancelBlock(row, { courierCancels: true })
  if (block) throw new ShipmentNotCancellable(block, ctx.storeId)
  if (row.status !== 'created') {
    throw new ShipmentActionRefused(CANCEL_BLOCK_MESSAGE.settled, ctx.storeId)
  }
  await leavePickup(ctx, row)
  const [updated] = await ctx.tx
    .update(shipment)
    .set({ status: 'cancelled', pickupId: null, updatedAt: new Date() })
    .where(eq(shipment.id, shipmentId))
    .returning()
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: row.orderId,
    body: `Marked AWB ${row.waybill} as cancelled (cancelled on ${options.courierLabel ?? 'the courier'}'s own app). Its items are back in Unfulfilled and in stock.`,
    author: options.author ?? null,
  })
  await unpackCancelled(ctx, row, options.author ?? null)
  return updated ?? row
}
