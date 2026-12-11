/** SOURCE OF TRUTH: markImportedOrderPaid — WHAT: record that an imported order's customer paid, even after it shipped / WHY: Shopify history can come over as "pending" though the money arrived (order #1317), and imports are otherwise read-only */
import { order, orderNote, payment } from '@commerce/db'
import { formatMoney } from '@commerce/money'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { canMarkImportedPaid, importedDuePaise } from './edit-rules'
import { recomputeOrderStatuses } from './recompute'

export class ImportedOrderNotPayable extends CommerceError {
  readonly reason: 'not_found' | 'not_imported' | 'closed'
  constructor(orderId: string, reason: ImportedOrderNotPayable['reason'], storeId?: string) {
    super(
      'IMPORTED_ORDER_NOT_PAYABLE',
      reason === 'closed'
        ? 'Only an imported order that is not cancelled and not refunded can be marked as paid here'
        : reason === 'not_imported'
          ? `Order ${orderId} was not imported; use Mark as paid in More actions`
          : `Order ${orderId} not found`,
      { storeId },
    )
    this.reason = reason
  }
}

const PAID_NOTE = (author: string, paise: number) =>
  paise > 0
    ? `Marked as paid by ${author}; ${formatMoney(paise, 'INR')} recorded as a manual payment.`
    : `Marked as paid by ${author}.`

/**
 * "Mark as paid" on an imported order (the Imported card and More actions). The source platform
 * said the money was still due, but the customer paid: the rest of the total is recorded as one
 * manual payment and `import_meta.financialStatus` reads `paid`, so the recompute (which derives
 * an imported order's statuses from that field) shows it paid. Works on shipped and delivered
 * imports too. Nothing else happens: the order stays a read-only import, no stock moves, no
 * invoice, no message to the customer, no app hooks or events. Recorded on the timeline. Locks
 * the order; an order already paid comes back as it is. A taken-over order is worked here and
 * uses the ordinary Mark as paid instead.
 */
export async function markImportedOrderPaid(
  ctx: StoreContext,
  orderId: string,
  author: string,
): Promise<typeof order.$inferSelect> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId)).for('update')
  if (!o) throw new ImportedOrderNotPayable(orderId, 'not_found', ctx.storeId)
  if (!o.importedFrom) throw new ImportedOrderNotPayable(orderId, 'not_imported', ctx.storeId)
  if (o.paymentStatus === 'paid') return o
  if (!canMarkImportedPaid(o)) throw new ImportedOrderNotPayable(orderId, 'closed', ctx.storeId)
  const payments = await ctx.tx
    .select({
      status: payment.status,
      amountPaise: payment.amountPaise,
      refundNeeded: payment.refundNeeded,
    })
    .from(payment)
    .where(eq(payment.orderId, orderId))
  const due = importedDuePaise({ totalPaise: o.totalPaise, payments })
  if (due > 0) {
    await ctx.tx.insert(payment).values({
      storeId: ctx.storeId,
      orderId,
      provider: 'manual',
      providerRef: `manual_${orderId}_${Date.now()}`,
      status: 'captured',
      amountPaise: due,
      // The rest of a part-paid import sits beside the source's capture on purpose.
      multiCapture: due < o.totalPaise,
    })
  }
  const meta = o.importMeta ?? { name: `#${o.number}` }
  await ctx.tx
    .update(order)
    .set({
      importMeta: { ...meta, financialStatus: 'paid' },
      checkoutPaidAt: o.checkoutPaidAt ?? new Date(),
    })
    .where(eq(order.id, orderId))
  await ctx.tx
    .insert(orderNote)
    .values({ storeId: ctx.storeId, orderId, body: PAID_NOTE(author, due), author })
  // Imported: derives the statuses from import_meta and writes no events.
  await recomputeOrderStatuses(ctx, orderId)
  const [after] = await ctx.tx.select().from(order).where(eq(order.id, orderId))
  if (!after) throw new ImportedOrderNotPayable(orderId, 'not_found', ctx.storeId)
  return after
}
