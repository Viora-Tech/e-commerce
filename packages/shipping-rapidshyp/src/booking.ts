/**
 * How RapidShyp books a shipment (`createShipment`).
 *
 * NO ORDER PUSH (8 Dec 2026, owner): RapidShyp is no longer sent every new order in advance.
 * Pushed orders went as a 10 cm cube and RapidShyp's Update Order refused every later package
 * change (2529, 2537, 2565), so no booking of a pushed order worked. Booking here now creates
 * the RapidShyp order at booking time with the real weight and box. Orders pushed before that
 * (`courier_order` rows `pushed`) still book through `bookPushed` and are still taken back on
 * a cancel (`cancelPushedOrder`).
 *
 * WRAPPER OR CREATE_ORDER: the plain Create Order API's own response is documented only as
 * `{ status, remarks, order_id, shipment: [] }` with no field-level detail inside `shipment`
 * ("structure not detailed"). The Wrapper API takes the same order fields and chains create +
 * assign AWB + generate label + schedule pickup server-side, and its response sample is fully
 * specified (`awbGenerated`, `awb`, `labelURL`, `pickupScheduled`, `shipmentId`, `orderId`, ...)
 * - but it assigns the courier by the account's courier priority, and once a shipment has an
 * AWB, `assign_awb` refuses to switch it ("Awb can not assign with this shipment id", seen
 * 14 Nov 2026: Blue Dart Air picked, Amazon Shipping booked, nothing recorded here). So:
 *  - no courier picked: the wrapper, as before;
 *  - a courier picked in the rate table: `create_order` (no courier), then `assign_awb` with
 *    that courier's code, then pickup and label. The shipment id is read tolerantly from the
 *    create answer (`shipment[0]`, one object, or top level; `shipmentId` or `shipment_id`);
 *    with none there, `approve_orders` is called, which RapidShyp support says answers with it
 *    (16 Nov 2026), then Track Order;
 *    the documented answer has `shipment: []`, and Track Order says "not found" until an AWB
 *    exists, so with no id the order is left on RapidShyp for the merchant to assign the courier
 *    there (owner, 14 Nov 2026), and staff are told so.
 *    If the courier is refused, the order just created is cancelled so nothing is left behind;
 *  - an order pushed earlier as pending: `assign_awb` on its shipment; refused, it stays as it
 *    was (it was there before this booking).
 *
 * ORDER IDS: orders go to RapidShyp under our order number (`2471`), with a suffix for the
 * order's later bookings (`2471-1`, `2471-2`; `courierOrderRef`), so merchants find them by
 * number on RapidShyp's panel. RapidShyp keeps an order id forever, cancelled or not. When it says
 * an id is taken ("Order ... already exists"), the order under it is looked up first
 * (`./existing`): already on a live AWB, that is the booking and no second copy is made (owner,
 * 14 Nov 2026); a picked courier is put on a pending order left there (`bookExisting`, 1 Dec
 * 2026: Get Order Info, Track Order, Approve Order, package updated before any approve).
 * Cancelled there (in RapidShyp's panel, or a half-failed booking) or not there: the next suffix
 * is tried, up to `-9` (owner, 12 Dec 2026; order 2580 had been cancelled in the panel and
 * every rebook stopped), and the order's timeline says "Booked as 2580-1 on RapidShyp (2580 was
 * cancelled there)". Every suffix taken, or the courier refused: staff are told what to do.
 * `providerRef` (what
 * `cancel_order` takes) is RapidShyp's echo of the id, else the id we sent. Known refusal
 * remarks are put in the merchant's words (`./remarks`), RapidShyp's own in brackets after them.
 *
 * WEIGHT (19 Dec 2026, order 2614 booked and charged at 3 kg for 1.08 kg): each item goes with its
 * own weight and SKU, and the weight RapidShyp applied is read back before a courier is put on,
 * which is when the wallet is charged (`./weight`). The wrapper charges in its one call, so there
 * the weight is only known afterwards and goes on the timeline. It was not swapped for
 * create_order + check + assign_awb: create_order often answers no shipment id, and an order with
 * none is left on RapidShyp with no courier, which the wrapper never does.
 */

import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  courierOrderRef,
  heldRefusal,
  isCourierRefusal,
} from '@commerce/shipping'
import { orderAmounts } from './amounts'
import { bookExisting, cancelItThere, isRefTaken, liveOrTaken, type RefTaken } from './existing'
import { type AssignedAwb, finishBooking, pickedCourier } from './finish'
import { packageDetails, updatePushedPackage } from './package'
import type { PickupAnswer } from './pickup'
import type { RapidshypConfig } from './rapidshyp'
import {
  AWB_TAKEN,
  explainRapidshypRemark,
  isDuplicateOrderRemark,
  rapidshypRefusal,
} from './remarks'
import {
  approveForShipmentId,
  type CreateOrderOnlyResponse,
  createdShipmentId,
  shipmentIdOf,
} from './shipment-id'
import type { FoundShipment } from './track'
import { mentionsWallet, walletAdvice } from './wallet'
import { bookedWeightNote, checkWeight, parcelItem } from './weight'

/** The adapter's own calls this flow is built from (auth, base URL and error mapping included). */
export type BookingCalls = {
  provider: string
  config: Pick<RapidshypConfig, 'storeName' | 'pickupAddressName'>
  post: <T>(path: string, body: unknown) => Promise<T>
  /** A GET with the same auth and error mapping (Get Order Info, `./order-info`). */
  get: <T>(path: string) => Promise<T>
  assignAwb: (shipmentId: string, courierCode?: string) => Promise<AssignedAwb>
  /**
   * The order's shipment id from Track Order by order id (create_order's answer has none), and
   * what Track Order said, for the staff message when it is not there.
   */
  findShipmentId: (
    orderRef: string,
    contact: { phone: string; email?: string | undefined },
  ) => Promise<FoundShipment>
  /** Waits between lookups; tests pass one that does not. */
  wait?: (ms: number) => Promise<void>
  cancel: (orderId: string) => Promise<void>
  schedulePickup: (shipmentId: string, awb: string) => Promise<PickupAnswer | undefined>
  generateLabel: (shipmentIds: string[]) => Promise<string | undefined>
  /**
   * The courier with this code on this parcel's route, from RapidShyp's serviceability list:
   * its name and price. Asked only for a refusal message missing either (`pickedCourier`).
   */
  courierQuote?: (
    input: CreateShipmentInput,
    courierCode: string,
  ) => Promise<{ name?: string | undefined; pricePaise?: number | undefined } | undefined>
}

type WrapperShipment = {
  shipmentId?: string | number
  awbGenerated?: boolean
  labelGenerated?: boolean
  pickupScheduled?: boolean
  awb?: string
  courierCode?: string
  courierName?: string
  labelURL?: string
  manifestURL?: string
  /** Unit not documented (sample 63.0), see `./weight`. */
  appliedWeight?: number | string | null
}

type WrapperResponse = {
  status?: string
  remarks?: string
  orderId?: string
  orderCreated?: boolean
  shipment?: WrapperShipment[]
}

const CREATE_ORDER = '/rapidshyp/apis/v1/create_order'
const WRAPPER = '/rapidshyp/apis/v1/wrapper'

/** How many order ids to try when RapidShyp says one is taken: `2471`, then `2471-1` to `2471-9`. */
const MAX_ORDER_REF_TRIES = 10

/** What create_order answered, short, for a staff message: its remark and the fields it had. */
const createAnswer = (r: CreateOrderOnlyResponse) =>
  `"${r.remarks ?? r.status ?? ''}", fields ${Object.keys(r).join(', ') || 'none'}, shipment ${JSON.stringify(r.shipment ?? null).slice(0, 80)}`

/** RapidShyp refused the order itself: its remark, in the merchant's words when known. */
const orderRefused = (provider: string, fallback: string, remarks: string | undefined) =>
  new CourierError('rejected', provider, rapidshypRefusal(fallback, remarks), {
    reason: remarks?.trim() || undefined,
  })

/** The order as RapidShyp takes it, filed under `orderRef`: the order number. */
function buildOrderPayload(
  config: BookingCalls['config'],
  input: CreateShipmentInput,
  orderRef = courierOrderRef(input),
) {
  const parcel = packageDetails(input)
  return {
    orderId: orderRef,
    orderDate: new Date().toISOString().slice(0, 10),
    storeName: config.storeName,
    billingIsShipping: true,
    pickupAddressName: config.pickupAddressName,
    shippingAddress: {
      firstName: input.to.name,
      addressLine1: input.to.line1,
      addressLine2: input.to.line2 ?? '',
      pinCode: input.to.pincode,
      phone: input.to.phone,
    },
    // One item at the parcel's weight: RapidShyp bills the sum of its saved products (`./weight`).
    orderItems: [parcelItem(input.lines, orderRef, parcel.packageWeight)],
    paymentMethod: input.paymentMode === 'cod' ? 'COD' : 'PREPAID',
    // Shipping, discount and the part paid, so RapidShyp collects the amount the admin shows.
    ...orderAmounts(input),
    packageDetails: parcel,
  }
}

/** What booking does with an id RapidShyp says it holds: a booking under it, or `RefTaken`. */
type OnTaken = (ref: string, remark: string | undefined) => Promise<CreateShipmentResult | RefTaken>

/** The order went to RapidShyp under `ref`, after the ids in `skipped` turned out to be spent. */
type Sent<T> = { ref: string; result: T; skipped: RefTaken[] }

/**
 * Send a new order (`create_order` or `wrapper`) under the order number. When RapidShyp says
 * that id is taken, `onTaken` looks the order up: a live booking under it comes back as
 * `{ booked }`; a spent id (cancelled there, not there) moves on to the next one: `2471`, then
 * `2471-1`, up to `MAX_ORDER_REF_TRIES` ids. Every one spent: staff are told (`allTaken`).
 */
async function sendOrder<T extends { status?: string; remarks?: string; orderCreated?: boolean }>(
  calls: BookingCalls,
  input: CreateShipmentInput,
  path: string,
  onTaken: OnTaken,
): Promise<Sent<T> | { booked: CreateShipmentResult }> {
  const skipped: RefTaken[] = []
  for (let skip = 0; skip < MAX_ORDER_REF_TRIES; skip += 1) {
    const ref = courierOrderRef(input, skip)
    let remark: string | undefined
    try {
      const result = await calls.post<T>(path, buildOrderPayload(calls.config, input, ref))
      const created =
        result.orderCreated === true || String(result.status ?? '').toUpperCase() === 'SUCCESS'
      if (created || !isDuplicateOrderRemark(result.remarks)) return { ref, result, skipped }
      remark = result.remarks
    } catch (error) {
      if (!(error instanceof CourierError) || !isDuplicateOrderRemark(error.reason)) throw error
      remark = error.reason
    }
    const answer = await onTaken(ref, remark)
    if (!isRefTaken(answer)) return { booked: withSkipped(answer, skipped) }
    skipped.push(answer)
  }
  throw allTaken(calls, input, skipped)
}

/** The order's timeline line when the booking went under a later id than the first one tried. */
function withSkipped(result: CreateShipmentResult, skipped: RefTaken[]): CreateShipmentResult {
  if (skipped.length === 0) return result
  const why = skipped
    .map((s) => `${s.ref} was ${s.cancelled ? 'cancelled' : 'already used'} there`)
    .join(', ')
  const note = `Booked as ${result.providerRef} on RapidShyp (${why}). Search ${result.providerRef} in RapidShyp's Orders to find it.`
  return { ...result, bookingNote: [note, result.bookingNote].filter(Boolean).join(' ') }
}

/** Every id from the order number to its last suffix is spent on RapidShyp. */
function allTaken(calls: BookingCalls, input: CreateShipmentInput, skipped: RefTaken[]) {
  const first = skipped[0]?.ref ?? courierOrderRef(input)
  const last = skipped.at(-1)?.ref ?? first
  return new CourierError(
    'rejected',
    calls.provider,
    `RapidShyp already holds order ids ${first} to ${last}, each cancelled or used there, so order ${input.orderNumber} could not be booked under a new id. Book it in RapidShyp under another order id, then add its AWB here with Ship › Shipped yourself.`,
    { reason: skipped.map((s) => `${s.ref}: ${s.said}`).join(' | ') },
  )
}

/** Book: a pending order, the merchant's courier, or the account's priority (see above). */
export async function bookRapidshypShipment(
  calls: BookingCalls,
  input: CreateShipmentInput,
): Promise<CreateShipmentResult> {
  const pushedShipment = input.pushed?.externalShipmentId
  if (pushedShipment) return bookPushed(calls, input, pushedShipment)
  if (input.serviceId) return bookChosen(calls, input, input.serviceId)
  return bookByPriority(calls, input)
}

/** A pending order already on RapidShyp: assign the courier to its shipment. */
async function bookPushed(
  calls: BookingCalls,
  input: CreateShipmentInput,
  shipmentId: string,
): Promise<CreateShipmentResult> {
  const orderRef = input.pushed?.externalOrderId || courierOrderRef(input)
  // The pushed order still has the package it was pushed with: it ships, and bills, as this one.
  await updatePushedPackage(calls.post, calls.provider, calls.config.storeName, orderRef, input)
  const weighed = await checkWeight(calls, input, orderRef, shipmentId, {
    packageSet: true,
    leave: async () => cancelItThere(orderRef),
  })
  let assigned: AssignedAwb
  try {
    assigned = await calls.assignAwb(shipmentId, input.serviceId)
  } catch (error) {
    // The pending order was there before this booking; it stays on RapidShyp as it was.
    const refusal = await courierRefused(
      calls,
      input,
      error,
      'The order is still on RapidShyp, not booked.',
    )
    const stays = input.keepUnbookedOnFailure && input.pushed && isCourierRefusal(error)
    throw stays && input.pushed && refusal instanceof CourierError
      ? heldRefusal(refusal, input.pushed)
      : refusal
  }
  const note = bookedWeightNote(assigned.appliedWeight, input, orderRef, weighed.note)
  return finishBooking(calls, shipmentId, assigned, { orderRef, note })
}

/** The merchant's courier: create the order with no courier, then assign that one. */
async function bookChosen(
  calls: BookingCalls,
  input: CreateShipmentInput,
  courierCode: string,
): Promise<CreateShipmentResult> {
  // A taken id: the order an earlier booking left there is booked, or the next suffix is tried.
  const sent = await sendOrder<CreateOrderOnlyResponse>(calls, input, CREATE_ORDER, (ref, remark) =>
    bookExisting(calls, input, ref, courierCode, remark),
  )
  if ('booked' in sent) return sent.booked
  const { ref, result, skipped } = sent
  if (!result.order_id && !createdShipmentId(result)) {
    throw orderRefused(calls.provider, 'RapidShyp rejected the order', result.remarks)
  }
  // cancel_order takes the id RapidShyp echoes back, which is the one we sent for "DEFAULT".
  const orderRef = result.order_id ? String(result.order_id) : ref
  // No id in the create answer: approve the order (RapidShyp's way to get one), then Track Order.
  const approved = createdShipmentId(result)
    ? { id: createdShipmentId(result), said: '' }
    : await approveForShipmentId(calls, orderRef)
  const lookup = approved.id ? approved : await shipmentIdOf(calls, input, result, orderRef)
  if (!lookup.id) {
    const courier = (await pickedCourier(calls, input)).name
    // RapidShyp's API gives no way to put a courier on a new order (create_order returns
    // `shipment: []`): the order stays there for the merchant to assign the courier in RapidShyp
    // (owner, 14 Nov 2026), instead of being cancelled.
    throw new CourierError(
      'rejected',
      calls.provider,
      `Order ${orderRef} is now on RapidShyp without a courier: RapidShyp does not let us assign ${courier} to a new order. Open order ${orderRef} in RapidShyp and assign ${courier} there, then add its AWB here with Ship › Shipped yourself.`,
      {
        reason: `create_order: ${createAnswer(result)}; approve_orders: ${approved.said}; track_order: ${lookup.said}`,
      },
    )
  }
  // Before the courier, which is when the wallet is charged: is it the parcel's own weight?
  const weighed = await checkWeight(calls, input, orderRef, lookup.id, {
    packageSet: false,
    leave: () => takeBack(calls, orderRef),
  })
  const shipmentId = weighed.shipmentId
  let assigned: AssignedAwb
  try {
    assigned = await calls.assignAwb(shipmentId, courierCode)
  } catch (error) {
    /* "Send to courier panel when booking fails": a refusal leaves the order made a moment ago on
       RapidShyp, unbooked with the real package, and booking again assigns its shipment
       (`bookPushed`). Otherwise nothing is left behind, so a rebook starts clean. */
    if (input.keepUnbookedOnFailure && isCourierRefusal(error)) {
      const refusal = await courierRefused(calls, input, error, keptNote(orderRef))
      throw refusal instanceof CourierError
        ? heldRefusal(refusal, { externalOrderId: orderRef, externalShipmentId: shipmentId })
        : refusal
    }
    throw await courierRefused(calls, input, error, await takeBack(calls, orderRef))
  }
  const note = bookedWeightNote(assigned.appliedWeight, input, orderRef, weighed.note)
  return withSkipped(await finishBooking(calls, shipmentId, assigned, { orderRef, note }), skipped)
}

/** No courier picked: the wrapper books by the account's courier priority, in one call. */
async function bookByPriority(
  calls: BookingCalls,
  input: CreateShipmentInput,
): Promise<CreateShipmentResult> {
  const sent = await sendOrder<WrapperResponse>(calls, input, WRAPPER, (ref, remark) =>
    liveOrTaken(calls, input, ref, remark),
  )
  if ('booked' in sent) return sent.booked
  const { ref, result: order, skipped } = sent
  if (!order.orderCreated) {
    throw orderRefused(calls.provider, 'RapidShyp rejected the order', order.remarks)
  }
  const first = order.shipment?.[0]
  const shipmentId = first?.shipmentId != null ? String(first.shipmentId) : undefined
  if (!shipmentId) {
    throw new CourierError(
      'bad_response',
      calls.provider,
      'RapidShyp created the order but returned no shipment id.',
    )
  }
  // The wrapper's own AWB step came back empty (no courier matched its priority): one retry,
  // letting RapidShyp pick its default courier again.
  let assignSaid: string | undefined
  const assigned: AssignedAwb | null = first?.awb
    ? {
        awb: first.awb,
        courierCode: first.courierCode,
        courierName: first.courierName,
        appliedWeight: first.appliedWeight,
      }
    : await calls.assignAwb(shipmentId).catch((error: unknown) => {
        if (error instanceof CourierError) assignSaid = error.reason?.trim() || undefined
        return null
      })
  if (!assigned?.awb) {
    // The order stays on RapidShyp either way; with the store's setting on, it is remembered.
    const held = input.keepUnbookedOnFailure
      ? { externalOrderId: order.orderId || ref, externalShipmentId: shipmentId }
      : undefined
    // An empty wallet answers "AWB allocation failed" (#2580): say to check it, not just refuse.
    const remark = assignSaid || order.remarks?.trim()
    const wallet = walletAdvice(remark, input.quotedPricePaise)
    if (wallet) {
      throw new CourierError(
        'rejected',
        calls.provider,
        `RapidShyp created shipment ${shipmentId} but could not assign a courier. ${wallet} (${remark})`,
        { reason: remark, held },
      )
    }
    const refusal = orderRefused(
      calls.provider,
      `RapidShyp created shipment ${shipmentId} but could not assign a courier`,
      order.remarks,
    )
    throw held ? heldRefusal(refusal, held) : refusal
  }
  const orderRef = order.orderId || ref
  const booked = await finishBooking(calls, shipmentId, assigned, {
    orderRef,
    note: bookedWeightNote(assigned.appliedWeight, input, orderRef),
    labelUrl: first?.labelURL,
    pickupScheduled: first?.pickupScheduled === true,
  })
  return withSkipped(booked, skipped)
}

/** Said when a refused order is left on RapidShyp on purpose (the store's setting). */
const keptNote = (orderRef: string) =>
  `Order ${orderRef} is on RapidShyp, not booked: book it there, or here again.`

/** Cancel an order this booking just made, and say for the merchant how that went. */
async function takeBack(calls: BookingCalls, orderRef: string): Promise<string> {
  try {
    await calls.cancel(orderRef)
    return `We cancelled order ${orderRef} on RapidShyp, so nothing is left there.`
  } catch {
    return `Order ${orderRef} is still on RapidShyp: cancel it there before booking again.`
  }
}

/**
 * RapidShyp would not put the picked courier on the shipment: a refusal naming the courier (by
 * name, looked up when the booking had none) and RapidShyp's reason. A wallet refusal, or
 * "AWB allocation failed" (what an empty wallet answered for #2580), says to recharge, with the
 * courier's price. A call that got no answer (timeout, outage, auth) keeps its own kind.
 */
async function courierRefused(
  calls: BookingCalls,
  input: CreateShipmentInput,
  error: unknown,
  note: string,
): Promise<unknown> {
  if (!(error instanceof CourierError)) return error
  if (error.kind !== 'rejected' && error.reason === undefined) return error
  const remark = error.reason?.trim() || 'no detail returned'
  const courier = await pickedCourier(calls, input, mentionsWallet(remark))
  // "Awb can not assign" on a fresh shipment means this courier said no, not that one is set.
  const known =
    walletAdvice(remark, courier.pricePaise) ??
    (AWB_TAKEN.test(remark) ? null : explainRapidshypRemark(remark))
  const advice = known ?? 'Pick another courier and book again.'
  return new CourierError(
    'rejected',
    calls.provider,
    `RapidShyp would not book ${courier.name}. ${note} ${advice} (${remark})`,
    { status: error.status, reason: error.reason, cause: error },
  )
}
