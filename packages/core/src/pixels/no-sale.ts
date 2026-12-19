/** SOURCE OF TRUTH: orders that are no new sale for Meta — WHAT: `noSaleReason`, why an order's Purchase is not sent at all: marked as a replacement, paid in full with store credit, or placed with a staff member's email / WHY: Meta counted these as sales an ad brought; the server job, the send job and the thank-you page must agree, or one of them still sends it */
import {
  authSchema,
  orderReplacement,
  payment,
  returnRequest,
  type StoreTx,
  storeMember,
} from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { paymentMethodKey } from '../payments/manual-collection'
import { STORE_CREDIT_PROVIDER } from '../payments/split-tender'
import type { NoSaleReason } from './client'

export type NoSaleOrder = { id: string; email: string | null; totalPaise: number }

/** Store credit spent on the order, at checkout or collected by staff. */
async function storeCreditPaise(tx: StoreTx, orderId: string): Promise<number> {
  const rows = await tx
    .select({
      provider: payment.provider,
      checkoutSession: payment.checkoutSession,
      amountPaise: payment.amountPaise,
    })
    .from(payment)
    .where(and(eq(payment.orderId, orderId), inArray(payment.status, ['captured', 'refunded'])))
  return rows
    .filter((p) => paymentMethodKey(p) === STORE_CREDIT_PROVIDER)
    .reduce((n, p) => n + p.amountPaise, 0)
}

/** The buyer's email is the sign-in email of someone who works in this store. */
async function isStaffEmail(tx: StoreTx, storeId: string, email: string): Promise<boolean> {
  const [member] = await tx
    .select({ id: storeMember.id })
    .from(storeMember)
    .innerJoin(authSchema.user, eq(authSchema.user.id, storeMember.userId))
    .where(
      and(
        eq(storeMember.storeId, storeId),
        eq(storeMember.status, 'active'),
        eq(sql`lower(${authSchema.user.email})`, email),
      ),
    )
    .limit(1)
  return member !== undefined
}

/**
 * Why this order is no sale to tell Meta about, or null when it is one. Cash on delivery and
 * orders paid with a gift card are sales, and so is one only partly paid with store credit.
 */
export async function noSaleReason(
  tx: StoreTx,
  storeId: string,
  o: NoSaleOrder,
): Promise<NoSaleReason | null> {
  const [marked] = await tx
    .select({ id: orderReplacement.id })
    .from(orderReplacement)
    .where(and(eq(orderReplacement.storeId, storeId), eq(orderReplacement.orderId, o.id)))
  if (marked) return 'replacement'
  // The new item of an exchange or warranty claim, when its old order was replaced once already.
  const [sent] = await tx
    .select({ id: returnRequest.id })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.storeId, storeId),
        eq(returnRequest.exchangeOrderId, o.id),
        inArray(returnRequest.kind, ['exchange', 'warranty']),
      ),
    )
    .limit(1)
  if (sent) return 'replacement'
  if (o.totalPaise > 0 && (await storeCreditPaise(tx, o.id)) >= o.totalPaise) return 'store_credit'
  const email = o.email?.trim().toLowerCase()
  if (email && (await isStaffEmail(tx, storeId, email))) return 'staff_order'
  return null
}
