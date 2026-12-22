/** SOURCE OF TRUTH: exchanges — WHAT: what a shopper may swap on an order and until when, asking for a swap (the last one is promised once), the free-exchange limit and the fee, offering something else when the wanted size sold out, the customer's answer, and holding the item longer / WHY: Orders → Returns and the shopper's exchange form share one set of checks; the steps every request has (approve, pickup, receive) stay in service.ts */
import { address, order, orderLine, returnRequest, returnRequestLine } from '@commerce/db'
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError, OutOfStock } from '../errors'
import { insertOutboxEvent } from '../outbox/write'
import { canAskFor, holdExchangeStock, holdUntil, releaseExchangeHold } from './exchange-hold'
import { alreadyReturning, deliveredAtFor, orderLinesWithImages } from './order-facts'
import { type Eligibility, exchangeFeePaise, feeDue, returnEligibility } from './policy'
import { checkShopperRequest } from './request-rules'
import {
  loadReturnPolicy,
  lockReturn,
  nextReturnNumber,
  ReturnNotAllowed,
  updateReturnRow,
} from './service'
import { type SwapChoices, swapChoices } from './swap-options'

/** The wanted size went while the customer was choosing: the form asks them to choose again. */
export class ExchangeSoldOut extends CommerceError {
  readonly variantTitle: string
  constructor(variantTitle: string, storeId?: string) {
    super('EXCHANGE_SOLD_OUT', `${variantTitle} just sold out. Choose another size.`, { storeId })
    this.variantTitle = variantTitle
  }
}

const FAMILY_MAX = 10

/**
 * The first order of a chain of exchanges and claims: an order made to send a swapped or replaced
 * item counts as the order it came from (free exchanges, and the day its warranty started).
 */
export async function firstOrderOf(ctx: StoreContext, orderId: string): Promise<string> {
  const seen = new Set([orderId])
  let at = orderId
  for (let i = 0; i < FAMILY_MAX; i++) {
    const [from] = await ctx.tx
      .select({ orderId: returnRequest.orderId })
      .from(returnRequest)
      .where(
        and(
          eq(returnRequest.exchangeOrderId, at),
          inArray(returnRequest.kind, ['exchange', 'warranty']),
        ),
      )
      .limit(1)
    if (!from || seen.has(from.orderId)) break
    at = from.orderId
    seen.add(at)
  }
  return at
}

/** Exchanges asked for on an order and every order its exchanges made; declined ones aside. */
export async function exchangesUsed(ctx: StoreContext, orderId: string): Promise<number> {
  let ids = [await firstOrderOf(ctx, orderId)]
  const seen = new Set(ids)
  let used = 0
  for (let i = 0; i < FAMILY_MAX && ids.length; i++) {
    const rows = await ctx.tx
      .select({ kind: returnRequest.kind, next: returnRequest.exchangeOrderId })
      .from(returnRequest)
      .where(
        and(
          inArray(returnRequest.orderId, ids),
          inArray(returnRequest.kind, ['exchange', 'warranty']),
          notInArray(returnRequest.status, ['rejected', 'cancelled']),
        ),
      )
    used += rows.filter((r) => r.kind === 'exchange').length
    ids = rows.flatMap((r) => (r.next && !seen.has(r.next) ? [r.next] : []))
    for (const id of ids) seen.add(id)
  }
  return used
}

export type ExchangeState = {
  /** Online exchanges are on, the window is open and something can be swapped. */
  open: boolean
  why: Eligibility['why'] | 'nothing_to_swap'
  closesAt: Date | null
  /** Units of each line that can still go back, and what it can become. */
  lines: (SwapChoices & {
    title: string
    variantTitle: string | null
    imageUrl: string | null
    productId: string
    returnable: number
  })[]
  /** What this exchange costs; 0 while a free one is left. */
  feePaise: number
}

/** What can be swapped on an order right now; null when the order is not here. */
export async function exchangeState(
  ctx: StoreContext,
  orderId: string,
  now = new Date(),
): Promise<ExchangeState | null> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId))
  if (!o) return null
  const policy = await loadReturnPolicy(ctx)
  const [deliveredAt, lines, returning, choices] = await Promise.all([
    deliveredAtFor(ctx, o),
    orderLinesWithImages(ctx, orderId),
    alreadyReturning(ctx, orderId),
    policy.exchanges ? swapChoices(ctx, orderId) : new Map<string, SwapChoices>(),
  ])
  const e = returnEligibility({
    policy: {
      ...policy,
      enabled: policy.exchanges && !o.importedFrom,
      windowDays: policy.exchange.windowDays,
    },
    status: o.status,
    deliveredAt,
    lines,
    alreadyReturning: returning,
    now,
  })
  const open = lines.flatMap((l) => {
    const swap = choices.get(l.id)
    const returnable = e.lines.find((x) => x.lineId === l.id)?.returnable ?? 0
    return swap && returnable > 0
      ? [
          {
            ...swap,
            title: l.title,
            variantTitle: l.variantTitle,
            imageUrl: l.imageUrl,
            productId: l.productId,
            returnable,
          },
        ]
      : []
  })
  const why = e.why === 'ok' && open.length === 0 ? 'nothing_to_swap' : e.why
  return {
    open: why === 'ok',
    why,
    closesAt: e.closesAt,
    lines: open,
    feePaise: policy.exchanges
      ? exchangeFeePaise(policy.exchange, await exchangesUsed(ctx, orderId))
      : 0,
  }
}

const CLOSED: Record<Exclude<ExchangeState['why'], 'ok'>, string> = {
  disabled: 'This shop does not take exchanges online. Please contact the shop.',
  cancelled: 'This order was cancelled, so there is nothing to exchange.',
  not_delivered: 'You can ask for an exchange once the order has been delivered.',
  window_closed: 'The time to exchange this order has passed.',
  nothing_left: 'Every item on this order is already being returned.',
  nothing_to_swap: 'There is no other size or colour to swap to right now.',
}

/** A new address typed or picked for this request, saved as its own snapshot like an order's. */
export type RequestAddress = {
  name: string
  line1: string
  line2?: string | null | undefined
  city: string
  stateCode: string
  pincode: string
  phone: string
}

export async function saveRequestAddress(ctx: StoreContext, a: RequestAddress): Promise<string> {
  const [row] = await ctx.tx
    .insert(address)
    .values({ ...a, line2: a.line2 || null, storeId: ctx.storeId })
    .returning({ id: address.id })
  if (!row) throw new CommerceError('ADDRESS_INSERT_FAILED', 'address insert returned nothing')
  return row.id
}

export type RequestExchangeInput = {
  orderId: string
  orderLineId: string
  quantity: number
  /** The variant wanted instead. */
  variantId: string
  wantedPickup: 'courier' | 'customer'
  /** Collect from and deliver to this address instead of the order's. */
  address?: RequestAddress | undefined
  note?: string | null | undefined
  /** The order must belong to this customer. */
  customerId: string
  now?: Date | undefined
}

/**
 * Ask to swap an item for another size or colour. Held to the store's exchange window, to units
 * the customer still has, and to variants that cost the same. Nothing is held yet: staff approve
 * first. Throws ExchangeSoldOut when someone else took (or just asked for) the last one.
 */
export async function requestExchange(ctx: StoreContext, input: RequestExchangeInput) {
  const refuse = (message: string) => new ReturnNotAllowed(message, ctx.storeId)
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, input.orderId)).for('update')
  if (!o || o.customerId !== input.customerId) throw refuse('Order not found')
  const state = await exchangeState(ctx, o.id, input.now)
  if (!state) throw refuse('Order not found')
  if (state.why !== 'ok') throw refuse(CLOSED[state.why])
  const line = state.lines.find((l) => l.lineId === input.orderLineId)
  if (!line) throw refuse('Choose the item you want to exchange.')
  if (!Number.isInteger(input.quantity) || input.quantity < 1) throw refuse('Choose how many.')
  if (input.quantity > line.returnable) {
    throw refuse('You can not exchange more than was delivered.')
  }
  const wanted = line.variants.find((v) => v.variantId === input.variantId && !v.current)
  if (!wanted) throw refuse('That option is not available.')
  const buyerState = input.address?.stateCode ?? (await orderState(ctx, o.shippingAddressId))
  const free = await canAskFor(ctx, {
    variantId: wanted.variantId,
    quantity: input.quantity,
    buyerState,
  })
  if (!free) throw new ExchangeSoldOut(wanted.title, ctx.storeId)
  const policy = await loadReturnPolicy(ctx)
  await checkShopperRequest(ctx, policy, {
    orderId: o.id,
    asks: 'exchange',
    orderLineIds: [line.lineId],
  })
  const now = line.variants.find((v) => v.current)
  const sizeChanged = line.options.some(
    (name, i) => /size/i.test(name) && now?.values[i] !== wanted.values[i],
  )
  const addressId = input.address ? await saveRequestAddress(ctx, input.address) : null
  const [row] = await ctx.tx
    .insert(returnRequest)
    .values({
      storeId: ctx.storeId,
      orderId: o.id,
      number: await nextReturnNumber(ctx),
      kind: 'exchange',
      status: 'requested',
      reason: sizeChanged ? 'size' : null,
      customerNote: input.note?.trim() || null,
      preferredResolution: 'exchange',
      wantedPickup: input.wantedPickup,
      addressId,
      feePaise: state.feePaise,
      restock: policy.restockAutomatically,
      requestedBy: 'customer',
    })
    .returning()
  if (!row) throw new CommerceError('RETURN_INSERT_FAILED', 'return insert returned nothing')
  await ctx.tx.insert(returnRequestLine).values({
    storeId: ctx.storeId,
    returnRequestId: row.id,
    orderLineId: line.lineId,
    quantity: input.quantity,
    exchangeVariantId: wanted.variantId,
  })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'return.requested', {
    orderId: o.id,
    returnId: row.id,
  })
  return row
}

async function orderState(ctx: StoreContext, addressId: string | null): Promise<string | null> {
  if (!addressId) return null
  const [a] = await ctx.tx.select().from(address).where(eq(address.id, addressId))
  return a && a.country === 'IN' ? a.stateCode : null
}

async function lockExchange(ctx: StoreContext, id: string) {
  const r = await lockReturn(ctx, id)
  if (r.kind !== 'exchange') throw new ReturnNotAllowed('This is not an exchange.', ctx.storeId)
  return r
}

const soldOut = (ctx: StoreContext) => (err: unknown) => {
  if (err instanceof OutOfStock) {
    throw new ReturnNotAllowed('That one is sold out now. Choose another.', ctx.storeId)
  }
  throw err
}

export type OfferInput = {
  choice: 'variant' | 'wait' | 'store_credit' | 'refund'
  variantId?: string | undefined
  /** `wait`: when the wanted size is expected back (`YYYY-MM-DD`). */
  expectedOn?: string | null | undefined
}

/**
 * The wanted size sold out before the request was approved: offer another one, waiting for
 * stock, store credit or a refund. Another size is held at once, so the customer's "yes" can
 * never find it gone. A new offer replaces the last one.
 */
export async function offerInstead(ctx: StoreContext, id: string, input: OfferInput) {
  const r = await lockExchange(ctx, id)
  const refuse = (message: string) => new ReturnNotAllowed(message, ctx.storeId)
  if (r.status !== 'requested') throw refuse('This exchange is already decided.')
  await releaseExchangeHold(ctx, r)
  if (input.choice === 'variant') {
    const [line] = await ctx.tx
      .select({ orderLineId: returnRequestLine.orderLineId })
      .from(returnRequestLine)
      .where(eq(returnRequestLine.returnRequestId, id))
    const choices = line ? (await swapChoices(ctx, r.orderId)).get(line.orderLineId) : undefined
    const offered = choices?.variants.find((v) => v.variantId === input.variantId && !v.current)
    if (!offered) throw refuse('Choose the size you want to offer.')
    const policy = await loadReturnPolicy(ctx)
    await holdExchangeStock(ctx, { ...r, heldStock: null }, holdUntil(policy.exchange.holdDays), {
      variantId: offered.variantId,
    }).catch(soldOut(ctx))
  }
  return updateReturnRow(ctx, id, {
    offer: {
      choice: input.choice,
      variantId: input.choice === 'variant' ? (input.variantId ?? null) : null,
      expectedOn: input.choice === 'wait' ? (input.expectedOn ?? null) : null,
      sentAt: new Date().toISOString(),
      answer: null,
      answeredAt: null,
    },
  })
}

/**
 * The customer's answer to an offer, theirs online (`customerId` checked) or noted by staff.
 * Yes approves the request as offered; no gives the held item back and staff decide what next.
 */
export async function answerOffer(
  ctx: StoreContext,
  id: string,
  input: { yes: boolean; customerId?: string | undefined },
) {
  const r = await lockExchange(ctx, id)
  if (input.customerId) {
    const [o] = await ctx.tx
      .select({ customerId: order.customerId })
      .from(order)
      .where(eq(order.id, r.orderId))
    if (o?.customerId !== input.customerId)
      throw new ReturnNotAllowed('Return not found', ctx.storeId)
  }
  if (r.status !== 'requested' || !r.offer || r.offer.answer) {
    throw new ReturnNotAllowed('This offer is already answered.', ctx.storeId)
  }
  const answeredAt = new Date()
  const offer = {
    ...r.offer,
    answer: input.yes ? ('yes' as const) : ('no' as const),
    answeredAt: answeredAt.toISOString(),
  }
  if (!input.yes) {
    await releaseExchangeHold(ctx, r)
    return updateReturnRow(ctx, id, { offer })
  }
  const moneyBack = offer.choice === 'store_credit' || offer.choice === 'refund'
  if (offer.choice === 'variant' || moneyBack) {
    await ctx.tx
      .update(returnRequestLine)
      .set({ exchangeVariantId: offer.choice === 'variant' ? offer.variantId : null })
      .where(eq(returnRequestLine.returnRequestId, id))
  }
  // The hold made with the offer may have run out while they were thinking.
  if (offer.choice === 'variant' && !r.heldStock) {
    const policy = await loadReturnPolicy(ctx)
    await holdExchangeStock(ctx, r, holdUntil(policy.exchange.holdDays)).catch(soldOut(ctx))
  }
  const row = await updateReturnRow(ctx, id, {
    offer,
    status: 'approved',
    approvedAt: answeredAt,
    // Money back is an ordinary return from here: no new item, no fee.
    ...(moneyBack
      ? { preferredResolution: offer.choice as 'store_credit' | 'refund', feePaise: null }
      : {}),
  })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'return.approved', {
    orderId: r.orderId,
    returnId: id,
  })
  return row
}

const CAN_HOLD = ['approved', 'in_transit', 'received']

/** Keep the new item off sale for the store's hold days from now; also re-holds an ended hold. */
export async function holdLonger(ctx: StoreContext, id: string) {
  const r = await lockExchange(ctx, id)
  if (!CAN_HOLD.includes(r.status) || r.exchangeOrderId || r.preferredResolution !== 'exchange') {
    throw new ReturnNotAllowed('There is nothing to hold for this exchange.', ctx.storeId)
  }
  const until = holdUntil((await loadReturnPolicy(ctx)).exchange.holdDays)
  if (r.heldStock) return updateReturnRow(ctx, id, { heldUntil: until })
  await holdExchangeStock(ctx, r, until).catch(soldOut(ctx))
  return lockReturn(ctx, id)
}

/**
 * The fee (or a repair price) was paid, or staff let it go. A note on the request only: money
 * for it is taken outside Koomerce for now, so no payment, sale or GST document is made.
 */
export async function settleFee(ctx: StoreContext, id: string, how: 'paid' | 'waived') {
  const r = await lockReturn(ctx, id)
  if (!feeDue(r)) return r
  return updateReturnRow(ctx, id, how === 'paid' ? { feePaidAt: new Date() } : { feePaise: 0 })
}

/** Titles of variants, for the cards that name them. */
export async function swapLines(ctx: StoreContext, returnId: string) {
  return ctx.tx
    .select({
      returnLineId: returnRequestLine.id,
      orderLineId: returnRequestLine.orderLineId,
      quantity: returnRequestLine.quantity,
      title: orderLine.title,
      from: orderLine.variantTitle,
      wantedId: returnRequestLine.exchangeVariantId,
      wanted: sql<
        string | null
      >`(select v.title from variant v where v.id = ${returnRequestLine.exchangeVariantId})`,
    })
    .from(returnRequestLine)
    .innerJoin(orderLine, eq(orderLine.id, returnRequestLine.orderLineId))
    .where(eq(returnRequestLine.returnRequestId, returnId))
    .orderBy(asc(returnRequestLine.id))
}
