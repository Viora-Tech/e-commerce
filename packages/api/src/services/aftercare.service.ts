/** SOURCE OF TRUTH: exchange and warranty pages — WHAT: everything Orders → Returns shows for an exchange or a claim beyond the return itself (the swap, the held item, the offer, cover, the test, the brand claim, the GST facts) / WHY: an ordinary return or RTO never loads any of it, so those pages stay as they were / WHERE: routers/aftercare.ts */
import {
  brandClaimView,
  CommerceError,
  canSendNow,
  claimItemCost,
  claimRiskFor,
  claimsBlock,
  claimsWithSerial,
  expectedOn,
  feeDue,
  getReturn,
  liveNewOrder,
  loadReturnPolicy,
  type OfferInput,
  offerInstead,
  type ReturnRow,
  type StoreContext,
  storeBrands,
  swapChoices,
  swapLines,
  waitingBrandClaimCount,
  warrantyState,
} from '@commerce/core'
import { address, customer, order } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { replacementGst } from './replacement-gst.service'

/** Business-rule refusals become BAD_REQUEST with our own words. */
export async function refuseKindly<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof CommerceError) throw new ORPCError('BAD_REQUEST', { message: err.message })
    throw err
  }
}

/** What the Returns list needs to know: which kinds the shop takes, and claims brands sit on. */
export async function aftercareSummary(ctx: StoreContext) {
  const [policy, waitingBrands] = await Promise.all([
    loadReturnPolicy(ctx),
    waitingBrandClaimCount(ctx),
  ])
  return { exchanges: policy.exchanges, warranty: policy.warranty.enabled, waitingBrands }
}

/** The swap: what comes back, what goes out, and whether the new item can still be had. */
async function exchangeSide(ctx: StoreContext, r: ReturnRow) {
  const lines = await swapLines(ctx, r.id)
  const first = lines[0]
  const wantedId = first?.wantedId ?? null
  // Not decided yet, or arrived with nothing held for it: is the new item still there to send?
  const open =
    r.preferredResolution === 'exchange' &&
    (r.status === 'requested' || (r.status === 'received' && !r.exchangeOrderId))
  const [choices, expected, available] = await Promise.all([
    first ? swapChoices(ctx, r.orderId).then((m) => m.get(first.orderLineId) ?? null) : null,
    wantedId ? expectedOn(ctx, wantedId) : null,
    // Only while it waits for an answer: an approved one holds its own item.
    open && wantedId && !r.heldStock ? canSendNow(ctx, r, wantedId, first?.quantity ?? 1) : null,
  ])
  return {
    lines,
    choices,
    /** The wanted item has gone: staff offer something else instead of approving. */
    soldOut: available === false,
    expectedOn: expected,
  }
}

/** The claim: cover of the faulty item, its serial number elsewhere, and the brand's side. */
async function warrantySide(ctx: StoreContext, r: ReturnRow) {
  const [state, lines, usedOn, brand, costPaise, brands] = await Promise.all([
    warrantyState(ctx, r.orderId),
    swapLines(ctx, r.id),
    claimsWithSerial(ctx, r),
    brandClaimView(ctx, r),
    claimItemCost(ctx, r.id),
    storeBrands(ctx),
  ])
  const item = state?.lines.find((l) => l.id === lines[0]?.orderLineId) ?? null
  const choices = item ? (await swapChoices(ctx, r.orderId)).get(item.id) : undefined
  return {
    cover: item && {
      startsAt: state?.startsAt ?? null,
      startFrom: state?.startFrom ?? null,
      endsAt: item.endsAt,
      covered: item.endsAt !== null && r.requestedAt.getTime() <= item.endsAt.getTime(),
      term: item.term,
      termFrom: item.termFrom,
      brand: item.brand,
    },
    /** Free units of the same item, for "3 in stock"; null when it is not counted or unknown. */
    free: choices?.variants.find((v) => v.current)?.free ?? null,
    canReplace: item !== null && (await canSendNow(ctx, r, item.variantId, 1)),
    usedOn,
    brand,
    costPaise,
    brands,
  }
}

/** "Block from claims" and the "check this customer" counts, for the claim page. */
async function claimGuardView(ctx: StoreContext, customerId: string) {
  const [block, risk] = await Promise.all([
    claimsBlock(ctx, customerId),
    claimRiskFor(ctx, [customerId]),
  ])
  return { customerId, block, risk: risk.get(customerId) ?? null }
}

export async function aftercareDetail(ctx: StoreContext, id: string) {
  const r = await getReturn(ctx, id)
  if (!r || (r.kind !== 'exchange' && r.kind !== 'warranty')) return null
  const [o] = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      placedAt: order.placedAt,
      importedFrom: order.importedFrom,
      customerId: order.customerId,
      name: customer.name,
      email: order.email,
      phone: order.phone,
    })
    .from(order)
    .leftJoin(customer, eq(customer.id, order.customerId))
    .where(eq(order.id, r.orderId))
  const newOrder = await liveNewOrder(ctx, r)
  const [exchange, warranty, policy, gst, guard] = await Promise.all([
    r.kind === 'exchange' ? exchangeSide(ctx, r) : null,
    r.kind === 'warranty' ? warrantySide(ctx, r) : null,
    loadReturnPolicy(ctx),
    replacementGst(ctx.tx, ctx.storeId, {
      orderId: newOrder?.id ?? null,
      replacesOrderId: r.orderId,
    }),
    r.kind === 'warranty' && o?.customerId ? claimGuardView(ctx, o.customerId) : null,
  ])
  return {
    id: r.id,
    kind: r.kind,
    order: o ?? null,
    newOrder,
    feeDue: feeDue(r),
    held: r.heldStock !== null && r.heldStock.length > 0,
    rules: policy.exchange,
    exchange,
    warranty,
    gst,
    /** The claim's customer: blocked from claims, and their claims and returns this year. */
    guard,
  }
}
export type AftercareDetail = NonNullable<Awaited<ReturnType<typeof aftercareDetail>>>

/** Offer something else; "wait for stock" says when, from the purchase orders on their way. */
export async function offerStoreReturn(ctx: StoreContext, id: string, input: OfferInput) {
  if (input.choice !== 'wait' || input.expectedOn) return offerInstead(ctx, id, input)
  const wanted = (await swapLines(ctx, id))[0]?.wantedId
  return offerInstead(ctx, id, {
    ...input,
    expectedOn: wanted ? await expectedOn(ctx, wanted) : null,
  })
}

/** The "Create claim" page: the order, and which of its items are covered until when. */
export async function claimOrder(ctx: StoreContext, orderId: string) {
  const [o] = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      placedAt: order.placedAt,
      status: order.status,
      importedFrom: order.importedFrom,
      customerId: order.customerId,
      name: customer.name,
      email: order.email,
      phone: order.phone,
      totalPaise: order.totalPaise,
      line1: address.line1,
      line2: address.line2,
      city: address.city,
      pincode: address.pincode,
    })
    .from(order)
    .leftJoin(customer, eq(customer.id, order.customerId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .where(eq(order.id, orderId))
  const state = o ? await warrantyState(ctx, orderId) : null
  return o && state ? { order: o, ...state } : null
}
