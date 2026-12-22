/** SOURCE OF TRUTH: shopperOrderActions, cancelOrderByShopper, changeOrderAddressByShopper — WHAT: the shop's own "Cancel order" and "Change address" on the order page, before anything ships: the guards, a straight cancel for unpaid and cash on delivery orders, a cancel request (fulfilment held, staff told) for paid ones, and an address change through the staff contact edit / WHY: shoppers fix their own mistakes without writing in, and the server re-checks every rule so a stale button changes nothing; money only ever goes back through staff's Cancel order */
import { address, fulfillmentOrder, order, orderLine, orderNote, shipment } from '@commerce/db'
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import { stateMatchesPincode } from '../checkout/pincode-state'
import { checkoutPincode } from '../checkout/rules'
import { storeCheckoutSettings } from '../checkout/service'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { insertOutboxEvent } from '../outbox/write'
import type { ReturnPolicy } from '../returns/policy'
import { loadReturnPolicy } from '../returns/service'
import { pickZone } from '../shipping/rates'
import { loadRateZones } from '../shipping/rates-service'
import { updateOrderContact } from './contact'
import { cancelsWithoutRefund } from './edit-rules'
import { holdFulfillment } from './fulfillment-hold'
import { ensureFulfillmentOrders } from './fulfillment-orders'
import { cancelOrderByStaff } from './staff-cancel'

/** Who the shop's own changes are signed as on the timeline and the hold. */
export const SHOPPER_AUTHOR = 'Customer'

/** The hold reason (and timeline line) of a cancel request starts with this; staff see it. */
export const CANCEL_REQUEST_PREFIX = 'Customer asked to cancel'

/** Why a shopper cancels, as they pick it. */
export const SHOPPER_CANCEL_REASONS = [
  'changed_mind',
  'ordered_by_mistake',
  'found_cheaper',
  'delivery_too_slow',
  'wrong_address',
  'other',
] as const
export type ShopperCancelReason = (typeof SHOPPER_CANCEL_REASONS)[number]

/** The timeline's words for each shopper reason. */
const REASON_WORDS: Record<ShopperCancelReason, string> = {
  changed_mind: 'Changed my mind',
  ordered_by_mistake: 'Ordered by mistake',
  found_cheaper: 'Found it cheaper elsewhere',
  delivery_too_slow: 'Delivery is too slow',
  wrong_address: 'Wrong address or details',
  other: 'Other',
}

/** Why an action is not open; `ok` when it is. */
export type SelfServiceWhy =
  | 'ok'
  /** The store has the switch off: no block at all. */
  | 'off'
  /** Cancelled, completed, a draft or imported history. */
  | 'closed'
  /** Packed, part packed or a courier booked. */
  | 'shipped'
  /** Pre-orders stay with staff. */
  | 'preorder'
  /** A cancel request already waits for staff. */
  | 'requested'
  /** An address abroad: changed by the store only. */
  | 'abroad'

export type SelfServiceState = {
  cancel: { why: SelfServiceWhy; mode: 'now' | 'request' }
  address: { why: SelfServiceWhy }
}

/** What the guards read about one order. */
export type SelfServiceFacts = {
  status: string
  fulfillmentStatus: string
  paymentStatus: string
  importedFrom: string | null
  /** A shipment that is not cancelled (booked, on its way or done). */
  shipmentBooked: boolean
  /** A pre-order line, or a deposit still owed. */
  preorder: boolean
  /** A cancel request is held for staff. */
  cancelRequested: boolean
  /** The parcel goes abroad. */
  abroad: boolean
}

/** The guards both actions share: open, nothing packed, no courier, no pre-order. */
function commonWhy(f: SelfServiceFacts): SelfServiceWhy {
  if (f.status !== 'open' || f.importedFrom !== null) return 'closed'
  if (f.fulfillmentStatus !== 'unfulfilled' || f.shipmentBooked) return 'shipped'
  if (f.preorder) return 'preorder'
  return 'ok'
}

/** Pure: which self-service actions this order allows, and how a cancel goes. */
export function selfServiceState(
  f: SelfServiceFacts,
  settings: ReturnPolicy['selfService'],
): SelfServiceState {
  const common = commonWhy(f)
  const mode = cancelsWithoutRefund(f) ? 'now' : 'request'
  const cancelWhy: SelfServiceWhy = !settings.cancel
    ? 'off'
    : common !== 'ok'
      ? common
      : f.cancelRequested
        ? 'requested'
        : 'ok'
  const addressWhy: SelfServiceWhy = !settings.changeAddress
    ? 'off'
    : common !== 'ok'
      ? common
      : f.cancelRequested
        ? 'requested'
        : f.abroad
          ? 'abroad'
          : 'ok'
  return { cancel: { why: cancelWhy, mode }, address: { why: addressWhy } }
}

/** Reads the facts for `selfServiceState`; null when the order is not in this store. */
export async function selfServiceFacts(
  ctx: StoreContext,
  orderId: string,
): Promise<(SelfServiceFacts & { row: typeof order.$inferSelect }) | null> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId))
  if (!o) return null
  const [booked] = await ctx.tx
    .select({ id: shipment.id })
    .from(shipment)
    .where(and(eq(shipment.orderId, orderId), ne(shipment.status, 'cancelled')))
    .limit(1)
  const [pre] = await ctx.tx
    .select({ id: orderLine.id })
    .from(orderLine)
    .where(and(eq(orderLine.orderId, orderId), eq(orderLine.preorder, true)))
    .limit(1)
  const holds = await ctx.tx
    .select({ code: fulfillmentOrder.holdCode, reason: fulfillmentOrder.holdReason })
    .from(fulfillmentOrder)
    .where(and(eq(fulfillmentOrder.orderId, orderId), isNotNull(fulfillmentOrder.heldAt)))
  const [shipTo] = o.shippingAddressId
    ? await ctx.tx
        .select({ country: address.country })
        .from(address)
        .where(eq(address.id, o.shippingAddressId))
    : []
  return {
    row: o,
    status: o.status,
    fulfillmentStatus: o.fulfillmentStatus,
    paymentStatus: o.paymentStatus,
    importedFrom: o.importedFrom,
    shipmentBooked: Boolean(booked),
    preorder: Boolean(pre) || (o.balanceDuePaise ?? 0) > 0 || (o.depositPaise ?? 0) > 0,
    cancelRequested: holds.some(
      (h) => h.code === 'customer_request' && h.reason?.startsWith(CANCEL_REQUEST_PREFIX),
    ),
    abroad: Boolean(shipTo && shipTo.country !== 'IN'),
  }
}

/** The self-service state of one order, with the store's switches. */
export async function shopperOrderActions(
  ctx: StoreContext,
  orderId: string,
): Promise<SelfServiceState | null> {
  const facts = await selfServiceFacts(ctx, orderId)
  if (!facts) return null
  const policy = await loadReturnPolicy(ctx)
  return selfServiceState(facts, policy.selfService)
}

/** A shopper's cancel or address change was refused; the message is for the shopper. */
export class SelfServiceRefused extends CommerceError {
  readonly why: SelfServiceWhy | 'unserviceable' | 'price_changes' | 'tax_changes' | 'invalid'
  readonly fields: Record<string, string>
  constructor(
    why: SelfServiceRefused['why'],
    message: string,
    storeId?: string,
    fields: Record<string, string> = {},
  ) {
    super('SELF_SERVICE_REFUSED', message, { storeId })
    this.why = why
    this.fields = fields
  }
}

const REFUSED: Record<Exclude<SelfServiceWhy, 'ok'>, string> = {
  off: 'This shop does not take changes online. Please contact the store.',
  closed: 'This order can no longer be changed online.',
  shipped: 'Your order is already being packed or shipped, so it cannot be changed online.',
  preorder: 'Pre-orders cannot be changed online. Please contact the store.',
  requested: 'You already asked to cancel this order. We will be in touch soon.',
  abroad: 'Addresses outside India can only be changed by the store. Please contact the store.',
}

/** Locks the order, then re-reads every guard under the lock. */
async function lockedState(ctx: StoreContext, orderId: string) {
  const [locked] = await ctx.tx
    .select({ id: order.id })
    .from(order)
    .where(eq(order.id, orderId))
    .for('update')
  if (!locked) throw new SelfServiceRefused('closed', REFUSED.closed, ctx.storeId)
  const facts = await selfServiceFacts(ctx, orderId)
  if (!facts) throw new SelfServiceRefused('closed', REFUSED.closed, ctx.storeId)
  const policy = await loadReturnPolicy(ctx)
  return { facts, state: selfServiceState(facts, policy.selfService) }
}

export type ShopperCancelInput = {
  orderId: string
  reason: ShopperCancelReason
  /** The shopper's own words, optional. */
  note?: string | undefined
}

export type ShopperCancelResult = { kind: 'cancelled' } | { kind: 'requested' }

/**
 * "Cancel order" from the shop. Unpaid (cash on delivery, an online payment that never came):
 * cancelled at once through staff's cancel (stock back, the shopper told, no refund to make;
 * `onlyWithoutRefund` re-checks that under the lock). Paid: never refunded here. The parcels are
 * held so nothing ships, the timeline says why, and staff finish it with Cancel order (which
 * takes a cancellation charge and refunds).
 */
export async function cancelOrderByShopper(
  ctx: StoreContext,
  input: ShopperCancelInput,
): Promise<ShopperCancelResult> {
  const { state } = await lockedState(ctx, input.orderId)
  if (state.cancel.why !== 'ok') {
    throw new SelfServiceRefused(state.cancel.why, REFUSED[state.cancel.why], ctx.storeId)
  }
  const words = REASON_WORDS[input.reason] ?? REASON_WORDS.other
  const note = input.note?.trim().slice(0, 500) || ''
  const said = note ? `${words}. ${note}` : words
  if (state.cancel.mode === 'now') {
    await cancelOrderByStaff(
      ctx,
      {
        orderId: input.orderId,
        reasonCode: 'customer',
        reason: `Cancelled by the customer online: ${said}`,
        restock: true,
        notifyCustomer: true,
        refund: 'none',
        onlyWithoutRefund: true,
        author: SHOPPER_AUTHOR,
      },
      [],
    )
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.customer_request', {
      orderId: input.orderId,
      customerRequest: 'cancelled',
    })
    return { kind: 'cancelled' }
  }
  await ensureFulfillmentOrders(ctx, input.orderId)
  const reason = `${CANCEL_REQUEST_PREFIX}: ${said}`.slice(0, 600)
  const held = await holdFulfillment(ctx, input.orderId, reason, {
    code: 'customer_request',
    heldBy: SHOPPER_AUTHOR,
  })
  if (held.length === 0) {
    // Staff already held it for another reason: take theirs over, so the request shows.
    await ctx.tx
      .update(fulfillmentOrder)
      .set({ holdReason: reason, holdCode: 'customer_request', updatedAt: new Date() })
      .where(
        and(
          eq(fulfillmentOrder.orderId, input.orderId),
          isNotNull(fulfillmentOrder.heldAt),
          inArray(fulfillmentOrder.status, ['open', 'on_hold']),
        ),
      )
  }
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: input.orderId,
    body: `${reason}. Fulfilment is on hold. Use Cancel order to cancel and refund, or Release hold to keep the order.`,
    author: SHOPPER_AUTHOR,
  })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.fulfillment_held', {
    orderId: input.orderId,
  })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.customer_request', {
    orderId: input.orderId,
    customerRequest: 'cancel',
  })
  return { kind: 'requested' }
}

export type ShopperAddressInput = {
  orderId: string
  name: string
  phone: string
  line1: string
  line2?: string | null | undefined
  city: string
  stateCode: string
  pincode: string
}

const CONTACT_STORE = 'Please contact the store to change it.'

/**
 * Whether the parcel can go to `next` for the price and tax already charged: the same state
 * (GST is split by state), a PIN code the store's COD block list allows on a COD order, and the
 * same shipping. A Delivery options route or several shipping profiles were priced on the PIN
 * code itself, so only the same PIN code keeps them; a zone rate keeps its price while the new
 * address falls in the same zone.
 */
async function assertSameCharges(
  ctx: StoreContext,
  o: typeof order.$inferSelect,
  before: { stateCode: string; pincode: string } | undefined,
  next: { stateCode: string; pincode: string },
) {
  const pin = checkoutPincode(next.pincode)
  if (!pin || !stateMatchesPincode(pin, next.stateCode)) {
    throw new SelfServiceRefused(
      'invalid',
      'Check the PIN code and state.',
      ctx.storeId,
      pin
        ? { stateCode: 'The state does not match this PIN code' }
        : { pincode: 'Enter a valid 6-digit PIN code' },
    )
  }
  if (!before) {
    throw new SelfServiceRefused(
      'unserviceable',
      `This order has no delivery address. ${CONTACT_STORE}`,
      ctx.storeId,
    )
  }
  if (before.stateCode.trim().toUpperCase() !== next.stateCode.trim().toUpperCase()) {
    throw new SelfServiceRefused(
      'tax_changes',
      `A new state changes the tax on your order. ${CONTACT_STORE}`,
      ctx.storeId,
    )
  }
  if (checkoutPincode(before.pincode) === pin) return
  if (o.paymentMethod === 'cod') {
    const settings = await storeCheckoutSettings(ctx)
    if (settings.cod.blockedPincodes.includes(pin)) {
      throw new SelfServiceRefused(
        'unserviceable',
        `Cash on delivery is not available at this PIN code. ${CONTACT_STORE}`,
        ctx.storeId,
      )
    }
  }
  const snap = o.shipping
  // Priced on the PIN code itself: a courier route, a "Calculated by courier" rate, a local
  // delivery or pickup, or several profiles' parts.
  if (snap?.delivery || snap?.local || snap?.courier || (snap?.profiles?.length ?? 0) > 1) {
    throw new SelfServiceRefused(
      'price_changes',
      `Delivery to a new PIN code is priced again. ${CONTACT_STORE}`,
      ctx.storeId,
    )
  }
  const zones = await loadRateZones(ctx.tx)
  if (zones.length === 0) return
  const zone = pickZone(zones, { stateCode: next.stateCode, pincode: pin })
  if (!zone) {
    throw new SelfServiceRefused(
      'unserviceable',
      `We do not deliver to this PIN code. ${CONTACT_STORE}`,
      ctx.storeId,
    )
  }
  const was = snap?.zoneId ?? pickZone(zones, before)?.id ?? null
  if (zone.id !== was) {
    throw new SelfServiceRefused(
      'price_changes',
      `Delivery to this PIN code costs a different amount. ${CONTACT_STORE}`,
      ctx.storeId,
    )
  }
}

/**
 * "Change address" from the shop, before anything ships. Same guards as the cancel, then the
 * price and tax check (`assertSameCharges`), then staff's contact edit (`updateOrderContact`:
 * a new snapshot, the old one dropped, the change on the timeline), and staff are told.
 */
export async function changeOrderAddressByShopper(
  ctx: StoreContext,
  input: ShopperAddressInput,
): Promise<{ changed: boolean }> {
  const { facts, state } = await lockedState(ctx, input.orderId)
  if (state.address.why !== 'ok') {
    throw new SelfServiceRefused(state.address.why, REFUSED[state.address.why], ctx.storeId)
  }
  const o = facts.row
  const [before] = o.shippingAddressId
    ? await ctx.tx.select().from(address).where(eq(address.id, o.shippingAddressId))
    : []
  await assertSameCharges(ctx, o, before, input)
  const result = await updateOrderContact(ctx, {
    orderId: input.orderId,
    name: input.name,
    email: o.email,
    phone: input.phone,
    address: {
      line1: input.line1,
      line2: input.line2 ?? null,
      city: input.city,
      stateCode: input.stateCode,
      pincode: checkoutPincode(input.pincode) ?? input.pincode,
    },
    alsoUpdateCustomer: false,
    author: SHOPPER_AUTHOR,
  })
  if (result.changed) {
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.customer_request', {
      orderId: input.orderId,
      customerRequest: 'address',
    })
  }
  return { changed: result.changed }
}
