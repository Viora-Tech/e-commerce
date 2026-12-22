import {
  activeShippingProviders,
  approveReturn,
  arrangeReturnPickup,
  CommerceError,
  closeReturn,
  exchangeReturn,
  exchangeWishes,
  getReturn,
  type HandRefundMethod,
  listReturns,
  loadReturnPolicy,
  orderReturnState,
  parseShippingSettings,
  type ReceiveReturnInput,
  type RequestReturnInput,
  type ReturnListFilter,
  type ReturnPolicy,
  receiveReturn,
  refundablePayments,
  refundReturn,
  rejectReturn,
  requestReturn,
  reshipReturn,
  restockReturn,
  returnCounts,
  rtoSummary,
  SerialError,
  saveReturnPolicy,
  setReturnCourierCost,
  storeCreditReturn,
  suggestedRefund,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { giftCard, order, shipment, store } from '@commerce/db'
import type { PaymentRegistry } from '@commerce/payments'
import {
  CourierError,
  describeCourierFailureForStaff,
  type ShippingRegistry,
} from '@commerce/shipping'
import { ORPCError } from '@orpc/server'
import { and, desc, eq, inArray, ne, notInArray } from 'drizzle-orm'
import { providerForPayment } from './order.service'
import { serialRefusal } from './serials.service'

/** Business-rule refusals become BAD_REQUEST with our own words; courier failures too. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof CourierError) {
      const detail = describeCourierFailureForStaff(err)
      throw new ORPCError('BAD_REQUEST', { message: detail })
    }
    if (err instanceof SerialError) serialRefusal(err)
    if (err instanceof CommerceError) throw new ORPCError('BAD_REQUEST', { message: err.message })
    throw err
  }
}

/** The couriers that may collect a return or carry a re-ship: new work, so never a switched off
 *  one. A return already on its way is followed by its own shipment's courier. */
async function couriersForNewWork(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
) {
  const [s] = await tx.select({ shipping: store.shipping }).from(store).where(eq(store.id, storeId))
  return activeShippingProviders(registry, parseShippingSettings(s?.shipping), secret).providers
}

/** Connected couriers that can collect a return from the shopper. */
async function pickupCouriers(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
) {
  const providers = await couriersForNewWork(tx, storeId, registry, secret)
  return providers
    .filter(
      (p) =>
        registry.get(p.id)?.capabilities.includes('reverse_pickup') &&
        typeof p.createReturnPickup === 'function',
    )
    .map((p) => ({ id: p.id, label: p.label }))
}

export const listStoreReturns = (tx: StoreTx, storeId: string, filter: ReturnListFilter) =>
  listReturns({ storeId, tx }, filter)

export const storeReturnCounts = (tx: StoreTx, storeId: string) => returnCounts({ storeId, tx })

export const storeReturnPolicy = (tx: StoreTx, storeId: string) => loadReturnPolicy({ storeId, tx })

/** A caller that does not send the exchange or warranty rules leaves them as they are. */
export async function updateStoreReturnPolicy(
  tx: StoreTx,
  storeId: string,
  input: { [K in keyof ReturnPolicy]?: ReturnPolicy[K] | undefined },
) {
  // A field the form did not send keeps what is saved (a page that knows fewer fields than the
  // policy has must not turn the others back to their defaults).
  const current = await loadReturnPolicy({ storeId, tx })
  const sent = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined))
  return saveReturnPolicy({ storeId, tx }, { ...current, ...sent })
}

/** The new item's order of an exchange or a claim, with its latest parcel. */
export type ReturnNewOrder = {
  id: string
  number: number
  createdAt: Date
  /** When it was packed and handed over (the order's fulfilled time); null until then. */
  sentAt: Date | null
  parcel: { courier: string; status: string; expectedDate: unknown } | null
}

/** The new orders of these returns by id; one still a draft or cancelled since is left out. */
async function newOrdersOf(tx: StoreTx, registry: ShippingRegistry, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, ReturnNewOrder>()
  const orders = await tx
    .select({
      id: order.id,
      number: order.number,
      createdAt: order.placedAt,
      sentAt: order.fulfilledAt,
    })
    .from(order)
    .where(and(inArray(order.id, [...ids]), notInArray(order.status, ['draft', 'cancelled'])))
  const parcels = await tx
    .select({
      orderId: shipment.orderId,
      provider: shipment.provider,
      status: shipment.status,
      tracking: shipment.tracking,
    })
    .from(shipment)
    .where(and(inArray(shipment.orderId, [...ids]), ne(shipment.status, 'cancelled')))
    .orderBy(desc(shipment.createdAt))
  return new Map(
    orders.map((o): [string, ReturnNewOrder] => {
      const p = parcels.find((x) => x.orderId === o.id)
      return [
        o.id,
        {
          ...o,
          parcel: p
            ? {
                courier: registry.get(p.provider)?.label ?? p.provider,
                status: p.status,
                expectedDate:
                  (p.tracking as { expectedDate?: unknown } | null)?.expectedDate ?? null,
              }
            : null,
        },
      ]
    }),
  )
}

/** The order page's Returns card: `orderReturnState`, with where each new item is. */
export async function orderReturns(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  orderId: string,
) {
  const state = await orderReturnState({ storeId, tx }, orderId)
  if (!state) return null
  const made = await newOrdersOf(
    tx,
    registry,
    state.returns.flatMap((r) => r.exchangeOrderId ?? []),
  )
  return {
    ...state,
    returns: state.returns.map((r) => ({
      ...r,
      newOrder: (r.exchangeOrderId && made.get(r.exchangeOrderId)) || null,
    })),
  }
}

export const storeRtoSummary = (tx: StoreTx, storeId: string, sinceDays: number) =>
  rtoSummary({ storeId, tx }, sinceDays)

/** The detail page: the return, what can be refunded, and which couriers can collect it. */
export async function returnDetail(
  tx: StoreTx,
  storeId: string,
  shippingRegistry: ShippingRegistry,
  secret: string,
  id: string,
) {
  const ctx = { storeId, tx }
  const r = await getReturn(ctx, id)
  if (!r) return null
  const [payments, couriers, policy, wishes] = await Promise.all([
    refundablePayments(ctx, r.orderId),
    pickupCouriers(tx, storeId, shippingRegistry, secret),
    loadReturnPolicy(ctx),
    exchangeWishes(ctx, id),
  ])
  const suggestion = r.status === 'received' ? await suggestedRefund(ctx, id) : null
  const [card] = r.giftCardId
    ? await tx
        .select({ id: giftCard.id, lastCharacters: giftCard.lastCharacters })
        .from(giftCard)
        .where(eq(giftCard.id, r.giftCardId))
    : []
  const [rtoShipment] = r.shipmentId
    ? await tx
        .select({ waybill: shipment.waybill, provider: shipment.provider })
        .from(shipment)
        .where(eq(shipment.id, r.shipmentId))
    : []
  return {
    ...r,
    refundable: payments,
    refundablePaise: payments.reduce((s, p) => s + p.availablePaise, 0),
    suggestedRefundPaise: suggestion?.amountPaise ?? null,
    /** The shop's refund fee already taken off the suggestion ("Refund fee −₹49"); 0: none. */
    refundFeePaise: suggestion?.feePaise ?? 0,
    pickupCouriers: couriers,
    policy,
    giftCard: card ?? null,
    rtoShipment: rtoShipment ?? null,
    /** What the shopper asked to swap to (an exchange for another size). */
    exchangeWishes: wishes,
  }
}

/** The merchant opens a return for the shopper (a phone call, a WhatsApp message). */
export const createStoreReturn = (
  tx: StoreTx,
  storeId: string,
  input: Omit<RequestReturnInput, 'requestedBy' | 'customerId'>,
) => run(() => requestReturn({ storeId, tx }, { ...input, requestedBy: 'merchant' }))

type PickupChoice =
  | { method: 'courier'; providerId: string }
  | { method: 'customer' }
  | { method: 'later' }

async function arrange(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  id: string,
  pickup: PickupChoice,
) {
  if (pickup.method === 'later') return null
  if (pickup.method === 'customer') return arrangeReturnPickup({ storeId, tx }, id, null)
  const provider = (await couriersForNewWork(tx, storeId, registry, secret)).find(
    (p) => p.id === pickup.providerId,
  )
  if (!provider) {
    throw new ORPCError('PRECONDITION_FAILED', {
      message: 'That courier is not connected, or it is switched off.',
    })
  }
  return arrangeReturnPickup({ storeId, tx }, id, provider)
}

/** Approve, and in the same step say how the parcel comes back (so the email can say it too). */
export const approveStoreReturn = (
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  id: string,
  pickup: PickupChoice,
) =>
  run(async () => {
    await approveReturn({ storeId, tx }, id)
    await arrange(tx, storeId, registry, secret, id, pickup)
    return getReturn({ storeId, tx }, id)
  })

export const arrangeStoreReturnPickup = (
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  id: string,
  pickup: PickupChoice,
) => run(() => arrange(tx, storeId, registry, secret, id, pickup))

export const rejectStoreReturn = (tx: StoreTx, storeId: string, id: string, note: string) =>
  run(() => rejectReturn({ storeId, tx }, id, note))

export const receiveStoreReturn = (
  tx: StoreTx,
  storeId: string,
  id: string,
  input: ReceiveReturnInput,
) => run(() => receiveReturn({ storeId, tx }, id, input))

export const restockStoreReturn = (
  tx: StoreTx,
  storeId: string,
  id: string,
  scan: { serials?: string[] | undefined; by: string },
) => run(() => restockReturn({ storeId, tx }, id, scan))

export const closeStoreReturn = (tx: StoreTx, storeId: string, id: string) =>
  run(() => closeReturn({ storeId, tx }, id))

export const setStoreReturnCourierCost = (
  tx: StoreTx,
  storeId: string,
  id: string,
  paise: number | null,
) => run(() => setReturnCourierCost({ storeId, tx }, id, paise))

/**
 * Refund to the original payment, through each gateway's own refund call, or, with `method`,
 * record money the merchant paid back by hand (UPI, bank transfer, cash).
 */
export const refundStoreReturn = (
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  secret: string,
  id: string,
  amountPaise: number,
  method?: HandRefundMethod,
) =>
  run(() =>
    refundReturn({ storeId, tx }, id, {
      amountPaise,
      method,
      providerFor: (providerId) => providerForPayment(tx, storeId, registry, secret, providerId),
    }),
  )

/**
 * Store credit onto the customer's balance (never a gift card code). The shopper hears about it
 * in the `return_refunded` message the outbox sends.
 */
export const storeCreditStoreReturn = (
  tx: StoreTx,
  storeId: string,
  secret: string,
  id: string,
  amountPaise: number,
  createdBy: string,
  expiresOn?: string | null | undefined,
) =>
  run(() => storeCreditReturn({ storeId, tx }, id, { amountPaise, secret, createdBy, expiresOn }))

export const exchangeStoreReturn = (
  tx: StoreTx,
  storeId: string,
  id: string,
  lines?: { variantId: string; quantity: number }[],
) => run(() => exchangeReturn({ storeId, tx }, id, { lines }))

/** Send an RTO parcel out again with the courier that carried it (or the store's first courier). */
export const reshipStoreReturn = (
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  id: string,
) =>
  run(async () => {
    const ctx = { storeId, tx }
    const r = await getReturn(ctx, id)
    if (!r) throw new ORPCError('NOT_FOUND')
    const providers = await couriersForNewWork(tx, storeId, registry, secret)
    const [was] = r.shipmentId
      ? await tx
          .select({ provider: shipment.provider })
          .from(shipment)
          .where(eq(shipment.id, r.shipmentId))
      : []
    const provider = providers.find((p) => p.id === was?.provider) ?? providers[0]
    if (!provider) {
      throw new ORPCError('PRECONDITION_FAILED', {
        message: 'Connect a courier in Apps, or switch one on, then try again.',
      })
    }
    return reshipReturn(ctx, id, provider)
  })
