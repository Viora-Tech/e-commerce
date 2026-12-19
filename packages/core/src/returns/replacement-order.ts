/** SOURCE OF TRUTH: sendNewItem — WHAT: the new item of an exchange or a warranty claim goes out as a ₹0 order linked to the old one, the way "Mark as replacement" links them / WHY: one way to say "this is not a new sale": the link keeps it out of sales, order counts, ads, points and commissions, and its cost lands in the two orders' one profit */
import { address, brandClaim, customer, order, orderLine, returnRequestLine } from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { OutOfStock } from '../errors'
import { convertDraft, createDraft } from '../order/drafts'
import { markReplacement, ReplacementNotAllowed } from '../order/replacement'
import { noteReplacedByReturn } from '../serials/returned'
import { releaseExchangeHold } from './exchange-hold'
import { feeDue, returnLabel } from './policy'
import {
  loadReturnPolicy,
  lockReturn,
  ReturnNotAllowed,
  type ReturnRow,
  updateReturnRow,
} from './service'

const WAIT: Record<string, string> = {
  arrives: 'Mark the old item received first. Your rules send the new one after it arrives.',
  picked_up: 'Your rules send the new item after the courier has picked the old one up.',
}

/** Whether the shop's rules let the new item go out at the request's status. */
async function assertMaySend(ctx: StoreContext, r: ReturnRow) {
  const refuse = (message: string) => new ReturnNotAllowed(message, ctx.storeId)
  if (r.kind === 'warranty') {
    if (r.status !== 'received') throw refuse('Mark the item received and test it first.')
    if (!r.testResult) throw refuse('Save the test result first.')
  } else if (r.kind === 'exchange') {
    if (r.preferredResolution !== 'exchange')
      throw refuse('The customer is not getting a new item.')
    const { sendWhen } = (await loadReturnPolicy(ctx)).exchange
    const from = { arrives: 0, picked_up: 1, straight_away: 2 }[sendWhen]
    const allowed = ['received', 'in_transit', 'approved'].slice(0, from + 1)
    if (!allowed.includes(r.status)) throw refuse(WAIT[sendWhen] ?? 'Approve the exchange first.')
  } else {
    throw refuse('Only an exchange or a warranty claim sends a new item this way.')
  }
  if (feeDue(r))
    throw refuse('The customer has not paid the fee yet. Mark it as paid or remove it.')
}

/** What goes out: the variant asked for, else (a claim) the same item again. */
async function newItems(ctx: StoreContext, returnId: string) {
  const rows = await ctx.tx
    .select({
      wanted: returnRequestLine.exchangeVariantId,
      original: orderLine.variantId,
      quantity: returnRequestLine.quantity,
    })
    .from(returnRequestLine)
    .innerJoin(orderLine, eq(orderLine.id, returnRequestLine.orderLineId))
    .where(eq(returnRequestLine.returnRequestId, returnId))
  return rows.map((l) => ({
    variantId: l.wanted ?? l.original,
    quantity: l.quantity,
    unitPricePaise: 0,
  }))
}

/**
 * Links the new order to the old one. An old order can only be replaced once by a saved link, so
 * a second exchange on it keeps the link the request itself holds; either way the new order
 * brought no new money (`carried_over_paise` 0) and no report counts it as a sale.
 */
async function linkOrders(ctx: StoreContext, r: ReturnRow, newOrderId: string, by: string) {
  const [claim] = await ctx.tx
    .select({ status: brandClaim.status, creditPaise: brandClaim.creditPaise })
    .from(brandClaim)
    .where(eq(brandClaim.returnRequestId, r.id))
  const received = r.receivedAt?.toISOString().slice(0, 10) ?? null
  try {
    await markReplacement(
      ctx,
      {
        orderId: newOrderId,
        replacesOrderId: r.orderId,
        reason: `${r.kind === 'warranty' ? 'Warranty claim' : 'Exchange'} ${returnLabel(r.number)}`,
        supplierCreditPaise: claim?.status === 'approved' ? claim.creditPaise : null,
        itemState: received ? 'received' : 'waiting',
        itemReceivedOn: received,
      },
      by,
    )
  } catch (err) {
    if (!(err instanceof ReplacementNotAllowed)) throw err
    await ctx.tx.update(order).set({ carriedOverPaise: 0 }).where(eq(order.id, newOrderId))
  }
}

/** The order a request's new item went out on, unless that order was cancelled since. */
export async function liveNewOrder(ctx: StoreContext, r: Pick<ReturnRow, 'exchangeOrderId'>) {
  if (!r.exchangeOrderId) return null
  const [o] = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      status: order.status,
      sentAt: order.fulfilledAt,
    })
    .from(order)
    .where(eq(order.id, r.exchangeOrderId))
  return o && o.status !== 'cancelled' ? o : null
}

/**
 * Creates the free order for the new item and links it. Its stock moves from the request's hold
 * to the order in this transaction, so it is never held twice. A second click returns the order
 * already made. No GST document follows: the queue leaves these orders out (plugin-gst-invoices).
 */
export async function sendNewItem(ctx: StoreContext, id: string, by: string) {
  const r = await lockReturn(ctx, id)
  const made = await liveNewOrder(ctx, r)
  if (made) return { orderId: made.id, orderNumber: made.number, created: false }
  // Its order was cancelled: the request is open again for a new one.
  const again = r.status === 'resolved' && r.resolution === 'exchange' && r.receivedAt !== null
  await assertMaySend(ctx, again ? { ...r, status: 'received' } : r)
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, r.orderId))
  if (!o) throw new ReturnNotAllowed('Order not found', ctx.storeId)
  const [to] = await ctx.tx
    .select()
    .from(address)
    .where(eq(address.id, sql`coalesce(${r.addressId}::uuid, ${o.shippingAddressId}::uuid)`))
  if (!to) throw new ReturnNotAllowed('This order has no address to send to.', ctx.storeId)
  const [cu] = o.customerId
    ? await ctx.tx
        .select({ name: customer.name })
        .from(customer)
        .where(eq(customer.id, o.customerId))
    : []
  await releaseExchangeHold(ctx, r)
  const draft = await createDraft(ctx, {
    customerId: o.customerId,
    email: o.email,
    phone: o.phone,
    customerName: cu?.name ?? null,
    shipping: {
      name: to.name,
      line1: to.line1,
      line2: to.line2 ?? undefined,
      city: to.city,
      stateCode: to.stateCode,
      pincode: to.pincode,
      phone: to.phone,
      countryCode: to.country,
    },
    lines: await newItems(ctx, id),
    discountPaise: 0,
    shippingPaise: 0,
    paymentMethod: 'manual',
    note: `${r.kind === 'warranty' ? 'Free replacement for warranty claim' : 'Exchange'} ${returnLabel(r.number)} of order #${o.number}`,
  })
  // Nothing is paid on it, so it is settled already: no "order paid" event, message or app job.
  await ctx.tx
    .update(order)
    .set({ checkoutPaidAt: new Date(), isTest: o.isTest })
    .where(and(eq(order.id, draft.id), eq(order.storeId, ctx.storeId)))
  // Saved first: placing the draft reads it to tell the customer the new item is on its way.
  await updateReturnRow(ctx, id, { exchangeOrderId: draft.id })
  const placed = await convertDraft(ctx, draft.id).catch((err) => {
    if (err instanceof OutOfStock) {
      throw new ReturnNotAllowed('The new item is sold out, so it cannot be sent.', ctx.storeId)
    }
    throw err
  })
  if (!placed) throw new ReturnNotAllowed('The new order could not be made.', ctx.storeId)
  await linkOrders(ctx, r, draft.id, by)
  await noteReplacedByReturn(ctx, r, draft.id, by)
  if (r.receivedAt) {
    await updateReturnRow(ctx, id, {
      status: 'resolved',
      resolution: 'exchange',
      resolvedAt: new Date(),
    })
  }
  return { orderId: draft.id, orderNumber: placed.number, created: true }
}
