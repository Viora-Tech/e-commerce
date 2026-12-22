/** SOURCE OF TRUTH: warranty claims — WHAT: until when each item of an order is covered, opening a claim (by the customer online, or by staff for them), the test result, and the endings that send the same item back (repaired, no fault, not covered) / WHY: a claim is a return request of its own kind: approving, pickup, receiving, refund and store credit are the ordinary steps (service.ts, resolve.ts), a free replacement is replacement-order.ts */
import { order, product, returnRequest, returnRequestLine, store } from '@commerce/db'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { insertOutboxEvent } from '../outbox/write'
import { noteUnitsSentAgain } from '../serials/returned'
import { checkShopperClaim } from './claim-guard'
import { firstOrderOf, type RequestAddress, saveRequestAddress } from './exchange'
import {
  alreadyReturning,
  deliveredAtFor,
  type OrderLineView,
  orderLinesWithImages,
} from './order-facts'
import {
  feeDue,
  returnLabel,
  WARRANTY_PROBLEMS,
  type WarrantyProblem,
  type WarrantyStart,
  type WarrantyTerm,
  type WarrantyTestResult,
  warrantyEndsAt,
  warrantyFor,
  warrantyProblemCode,
} from './policy'
import { checkShopperRequest } from './request-rules'
import {
  loadReturnPolicy,
  lockReturn,
  nextReturnNumber,
  type ReceiveReturnInput,
  ReturnNotAllowed,
  receiveReturn,
  updateReturnRow,
} from './service'
import { productCollectionIds, warrantyRuleRows } from './warranty-rules'

export type WarrantyLine = OrderLineView & {
  brand: string | null
  term: WarrantyTerm
  /** Where the length came from, for "24 months (Zero Drift)". */
  termFrom: 'product' | 'collection' | 'brand' | 'usual'
  /** The last moment it is covered; null with no warranty. */
  endsAt: Date | null
  covered: boolean
  askSerial: boolean
  /** Units not already in a live return, exchange or claim. */
  claimable: number
  /** Nothing of it has left the shop yet. */
  notSent: boolean
}

export type WarrantyState = {
  /** When cover started, and whether that is the delivery day or (unknown) the order day. */
  startsAt: Date
  startFrom: WarrantyStart
  /** Cover carried over from an earlier order, which this one replaces. */
  inherited: boolean
  /** The customer can claim online now: the feature is on, it reached them, something is covered. */
  open: boolean
  lines: WarrantyLine[]
}

export type CoverStart = Pick<WarrantyState, 'startsAt' | 'startFrom' | 'inherited'>

/** When an order's cover starts (see `warrantyState`): claims and Serial numbers both ask here. */
export async function coverStart(
  ctx: StoreContext,
  o: Pick<typeof order.$inferSelect, 'id' | 'deliveredAt' | 'placedAt'>,
): Promise<CoverStart> {
  const firstId = await firstOrderOf(ctx, o.id)
  const [first] =
    firstId === o.id ? [o] : await ctx.tx.select().from(order).where(eq(order.id, firstId))
  const start = first ?? o
  const deliveredAt = await deliveredAtFor(ctx, start)
  return {
    startsAt: deliveredAt ?? start.placedAt,
    startFrom: deliveredAt ? 'delivered' : 'ordered',
    inherited: firstId !== o.id,
  }
}

/**
 * Each item's cover. It counts from the day the order was delivered; with no delivery day on
 * record (an order brought over from another platform) from the day it was placed, and the
 * screens say so. An item that came as a replacement or a swapped size keeps the cover of the
 * order it came from.
 */
export async function warrantyState(
  ctx: StoreContext,
  orderId: string,
  now = new Date(),
): Promise<WarrantyState | null> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId))
  if (!o) return null
  const { startsAt, startFrom, inherited } = await coverStart(ctx, o)
  const [policy, rules, lines, returning, reached, [s]] = await Promise.all([
    loadReturnPolicy(ctx),
    warrantyRuleRows(ctx),
    orderLinesWithImages(ctx, orderId),
    alreadyReturning(ctx, orderId),
    inherited ? deliveredAtFor(ctx, o) : null,
    ctx.tx.select({ timezone: store.timezone }).from(store).where(eq(store.id, ctx.storeId)),
  ])
  const productIds = [...new Set(lines.map((l) => l.productId))]
  const [brands, collections] = await Promise.all([
    productIds.length
      ? ctx.tx
          .select({ id: product.id, vendor: product.vendor })
          .from(product)
          .where(inArray(product.id, productIds))
      : [],
    rules.some((r) => r.kind === 'collection') ? productCollectionIds(ctx, productIds) : new Map(),
  ])
  const imported = o.importedFrom !== null
  const views = lines
    .filter((l) => !l.giftCard)
    .map((l) => {
      const brand = brands.find((b) => b.id === l.productId)?.vendor || null
      const cover = warrantyFor(policy.warranty, rules, {
        productId: l.productId,
        brand,
        collectionIds: collections.get(l.productId),
      })
      const endsAt = cover.term
        ? warrantyEndsAt(startsAt, cover.term, s?.timezone || undefined)
        : null
      // Orders brought over keep no packed quantities: every unit on them was sent.
      const sent = imported ? l.quantity : Math.min(l.fulfilledQuantity, l.quantity)
      return {
        ...l,
        brand,
        term: cover.term,
        termFrom: cover.from,
        endsAt,
        covered: endsAt !== null && now.getTime() <= endsAt.getTime(),
        askSerial: cover.askSerial,
        claimable: Math.max(0, sent - (returning.get(l.id) ?? 0)),
        notSent: sent < 1,
      }
    })
  const live = o.status !== 'cancelled' && o.status !== 'draft'
  const arrived = inherited ? reached !== null : startFrom === 'delivered'
  return {
    startsAt,
    startFrom,
    inherited,
    open:
      policy.warranty.enabled &&
      live &&
      (arrived || (imported && importedDelivered(o.importMeta))) &&
      views.some((l) => l.covered && l.claimable > 0),
    lines: views,
  }
}

/** The other platform says the parcel went out or arrived. */
const importedDelivered = (meta: typeof order.$inferSelect.importMeta): boolean =>
  (meta?.deliveryStatuses ?? []).includes('delivered') ||
  meta?.fulfillmentStatus?.toLowerCase() === 'fulfilled'

export type RequestWarrantyInput = {
  orderId: string
  orderLineId: string
  problem: WarrantyProblem
  note?: string | null | undefined
  photos?: string[] | undefined
  videoUrl?: string | null | undefined
  /** Links to proof too big to upload (Google Drive, YouTube...); http(s) only, at most 3. */
  links?: string[] | undefined
  serialNumber?: string | null | undefined
  wantedPickup?: 'courier' | 'customer' | null | undefined
  address?: RequestAddress | undefined
  requestedBy: 'customer' | 'merchant'
  customerId?: string | undefined
  /** Staff already hold the item: the claim opens as received, with no "send it back" message. */
  alreadyBack?: { condition: ReceiveReturnInput['condition']; by?: string | null } | undefined
  now?: Date | undefined
}

const MAX_PHOTOS = 4

/**
 * Open a warranty claim for one faulty item. A customer is held to the store's switch, to the
 * cover of the item and to what they still have. Staff opening one for a customer may also take
 * an item whose cover has ended. Works on orders brought over from another platform.
 */
export async function requestWarranty(ctx: StoreContext, input: RequestWarrantyInput) {
  const refuse = (message: string) => new ReturnNotAllowed(message, ctx.storeId)
  const byCustomer = input.requestedBy === 'customer'
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, input.orderId)).for('update')
  if (!o || (byCustomer && o.customerId !== input.customerId)) throw refuse('Order not found')
  const policy = await loadReturnPolicy(ctx)
  if (!policy.warranty.enabled) {
    throw refuse(
      byCustomer
        ? 'This shop does not take warranty claims online. Please contact the shop.'
        : 'Turn on warranty claims in Return rules first.',
    )
  }
  const state = await warrantyState(ctx, o.id, input.now)
  if (!state) throw refuse('Order not found')
  if (byCustomer && !state.open) throw refuse('No item on this order is under warranty.')
  if (o.status === 'cancelled' || o.status === 'draft') {
    throw refuse('This order was cancelled, so there is nothing to claim.')
  }
  const line = state.lines.find((l) => l.id === input.orderLineId)
  if (!line) throw refuse('Choose the faulty item.')
  if (line.claimable < 1) throw refuse('This item is already being returned.')
  if (byCustomer && !line.covered) throw refuse('The warranty on this item has ended.')
  if (!WARRANTY_PROBLEMS.includes(input.problem)) throw refuse('Choose what is wrong.')
  if (byCustomer) {
    await checkShopperClaim(ctx, policy, {
      customerId: o.customerId,
      orderLineId: line.id,
      claimable: line.claimable,
      now: input.now,
    })
    await checkShopperRequest(ctx, policy, { orderId: o.id, asks: 'warranty', orderLineIds: [] })
  }
  const url = (u: string) => /^https?:\/\//.test(u)
  const addressId = input.address ? await saveRequestAddress(ctx, input.address) : null
  const [row] = await ctx.tx
    .insert(returnRequest)
    .values({
      storeId: ctx.storeId,
      orderId: o.id,
      number: await nextReturnNumber(ctx),
      kind: 'warranty',
      status: 'requested',
      reason: warrantyProblemCode(input.problem),
      customerNote: input.note?.trim() || null,
      photos: (input.photos ?? []).filter(url).slice(0, MAX_PHOTOS),
      videoUrl: input.videoUrl && url(input.videoUrl) ? input.videoUrl : null,
      links: (input.links ?? []).filter((u) => url(u) && u.length <= 500).slice(0, 3),
      serialNumber: input.serialNumber?.trim().slice(0, 100) || null,
      wantedPickup: input.wantedPickup ?? null,
      addressId,
      // A faulty item is never put back on sale by itself; staff can still choose to.
      restock: false,
      requestedBy: input.requestedBy,
    })
    .returning()
  if (!row) throw new CommerceError('RETURN_INSERT_FAILED', 'return insert returned nothing')
  await ctx.tx.insert(returnRequestLine).values({
    storeId: ctx.storeId,
    returnRequestId: row.id,
    orderLineId: line.id,
    quantity: 1,
  })
  const here = byCustomer ? undefined : input.alreadyBack
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'return.requested', {
    orderId: o.id,
    returnId: row.id,
    // The "we received it" message that follows says it all.
    ...(here ? { notifyCustomer: false } : {}),
  })
  if (!here) return row
  // Approved without `return.approved`: that message asks the customer to send the item.
  await updateReturnRow(ctx, row.id, { status: 'approved', approvedAt: new Date() })
  return receiveReturn(ctx, row.id, {
    condition: here.condition,
    restock: false,
    by: here.by ?? null,
  })
}

async function lockClaim(ctx: StoreContext, id: string) {
  const r = await lockReturn(ctx, id)
  if (r.kind !== 'warranty')
    throw new ReturnNotAllowed('This is not a warranty claim.', ctx.storeId)
  return r
}

/** What staff found when they tested the item. Can be changed until the claim is settled. */
export async function saveTestResult(
  ctx: StoreContext,
  id: string,
  input: { result: WarrantyTestResult; note?: string | null | undefined },
) {
  const r = await lockClaim(ctx, id)
  if (r.status !== 'received' || r.resolution) {
    throw new ReturnNotAllowed('Mark the item received first, then test it.', ctx.storeId)
  }
  return updateReturnRow(ctx, id, {
    testResult: input.result,
    testNote: input.note?.trim() || null,
    testedAt: new Date(),
  })
}

/** Repair it and send the same item back: free, or for a price the customer pays first. */
export async function repairItem(ctx: StoreContext, id: string, pricePaise: number) {
  const r = await lockClaim(ctx, id)
  if (r.status !== 'received' || !r.testResult) {
    throw new ReturnNotAllowed('Save the test result first.', ctx.storeId)
  }
  if (r.resolution) throw new ReturnNotAllowed('This claim is already settled.', ctx.storeId)
  if (!Number.isInteger(pricePaise) || pricePaise < 0) {
    throw new ReturnNotAllowed('Enter the price in rupees.', ctx.storeId)
  }
  return updateReturnRow(ctx, id, {
    resolution: 'repair',
    feePaise: pricePaise || null,
    feePaidAt: null,
  })
}

/**
 * The same item is on its way back to the customer: repaired, with nothing wrong, not covered, or
 * declined. Staff book the courier themselves and note it here. No stock, money or GST changes.
 */
export async function sendItemBack(
  ctx: StoreContext,
  id: string,
  input: { courier?: string | null | undefined; waybill?: string | null | undefined },
  by: string | null = null,
) {
  const r = await lockClaim(ctx, id)
  const declined = r.status === 'rejected' && r.receivedAt !== null
  if (!declined && (r.status !== 'received' || !r.testResult)) {
    throw new ReturnNotAllowed('Save the test result first.', ctx.storeId)
  }
  if (r.sentBackAt) throw new ReturnNotAllowed('This item is already on its way.', ctx.storeId)
  if (r.resolution === 'repair' && feeDue(r)) {
    throw new ReturnNotAllowed('The customer has not paid for the repair yet.', ctx.storeId)
  }
  await noteUnitsSentAgain(ctx, r, by)
  const now = new Date()
  return updateReturnRow(ctx, id, {
    sentBackAt: now,
    sentBackCourier: input.courier?.trim().slice(0, 80) || null,
    sentBackWaybill: input.waybill?.trim().slice(0, 80) || null,
    ...(declined
      ? {}
      : {
          status: 'resolved' as const,
          resolution: r.resolution ?? ('send_back' as const),
          resolvedAt: now,
        }),
  })
}

/** Other claims with the same serial number, newest first: "Used on another claim?". */
export async function claimsWithSerial(
  ctx: StoreContext,
  r: { id: string; serialNumber: string | null },
) {
  const serial = r.serialNumber?.trim().toLowerCase()
  if (!serial) return []
  const rows = await ctx.tx
    .select({ id: returnRequest.id, number: returnRequest.number })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequest.kind, 'warranty'),
        ne(returnRequest.id, r.id),
        sql`lower(trim(${returnRequest.serialNumber})) = ${serial}`,
      ),
    )
    .orderBy(sql`${returnRequest.number} desc`)
    .limit(3)
  return rows.map((x) => ({ id: x.id, label: returnLabel(x.number) }))
}
