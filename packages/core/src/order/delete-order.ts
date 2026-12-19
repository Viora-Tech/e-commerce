/** SOURCE OF TRUTH: deleteOrder — WHAT: "Delete order" on a placed order (Shopify's), for good: only a cancelled, archived or test order, only with its number typed back, never while a GST invoice or any numbered GST document stands / WHY: owner, 12 Dec 2026: cancelled and test orders cluttered the list; numbered GST documents must be kept for GSTR-1 (and point at the order), so they block it / WHERE: api `orders.deleteOrder` (owner-only `orders.delete`), admin order page and row ⋯ */
import { order, type StoreTx } from '@commerce/db'
import { formatMoney } from '@commerce/money'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { orderDeletable } from './edit-rules'
import { purgeOrderRows } from './order-purge'
import { orderRowsElsewhere, purgeOrderRowsElsewhere } from './store-scope'

/** Why an order cannot be deleted, in the words the admin shows. */
export class OrderNotDeletable extends CommerceError {
  constructor(code: string, message: string, storeId?: string) {
    super(code, message, { storeId })
  }
}

type GstDoc = { kind: string; status: string; number: string | null; total_paise: number }

/** The order's GST documents (an app's table, same database). */
async function gstDocuments(tx: StoreTx, storeId: string, orderId: string): Promise<GstDoc[]> {
  const rows = await tx.execute<GstDoc>(
    sql`select kind, status, number, total_paise from invoice where store_id = ${storeId} and order_id = ${orderId}
      union all
      select 'delivery_challan', status, number, value_paise from delivery_challan where store_id = ${storeId} and order_id = ${orderId}`,
  )
  return [...rows]
}

/**
 * Refuses while a GST document stands in the way. An issued tax invoice not fully reversed by
 * issued credit notes: void it first. Otherwise any numbered document (a cancelled invoice, a
 * credit note, a voucher, a delivery challan) must be kept for GST records, and it points at the order.
 */
function assertNoGstDocuments(docs: readonly GstDoc[], storeId: string): void {
  const issued = (kind: string) => docs.filter((d) => d.kind === kind && d.status === 'issued')
  const billed = issued('tax_invoice').reduce((n, d) => n + d.total_paise, 0)
  const credited = issued('credit_note').reduce((n, d) => n + d.total_paise, 0)
  if (billed > 0 && credited < billed) {
    throw new OrderNotDeletable(
      'GST_INVOICE_ISSUED',
      'Void its GST invoice with a credit note first.',
      storeId,
    )
  }
  const numbered = docs.filter((d) => d.number).map((d) => d.number)
  if (numbered.length) {
    throw new OrderNotDeletable(
      'GST_DOCUMENTS_KEPT',
      `This order has numbered GST documents (${numbered.join(', ')}). They must be kept for your GST records, so the order can't be deleted. Archive it instead.`,
      storeId,
    )
  }
}

/** Rows of the order under another store that Delete order never removes, in the admin's words. */
const KEPT_ELSEWHERE = {
  order_line: 'items',
  return_request: 'a return',
  invoice_numbered: 'a numbered GST document',
} as const

export type DeletedOrder = {
  id: string
  number: number
  totalPaise: number
  email: string | null
  status: string
}

/**
 * Deletes one placed order and every row hanging off it (`purgeOrderRows`), in the caller's
 * transaction. Refuses (OrderNotDeletable) unless the order is cancelled, archived or a test
 * order, `confirmNumber` is its number, and no GST document blocks it. Stock is NOT changed: a
 * cancelled order gave its stock back at the cancel; an archived or test order that still holds
 * packed or committed units keeps those numbers as they are (adjust stock by hand if needed).
 * Throws NOT_FOUND for an order outside this store.
 */
export async function deleteOrder(
  ctx: StoreContext,
  input: { orderId: string; confirmNumber: number },
): Promise<DeletedOrder> {
  const { tx, storeId } = ctx
  const [o] = await tx
    .select({
      id: order.id,
      number: order.number,
      status: order.status,
      archivedAt: order.archivedAt,
      isTest: order.isTest,
      totalPaise: order.totalPaise,
      email: order.email,
    })
    .from(order)
    .where(and(eq(order.id, input.orderId), eq(order.storeId, storeId)))
    .for('update')
  if (!o) throw new CommerceError('NOT_FOUND', 'Order not found', { storeId })
  if (!orderDeletable(o)) {
    throw new OrderNotDeletable(
      'ORDER_NOT_DELETABLE',
      o.status === 'draft'
        ? 'Drafts are deleted from Drafts.'
        : 'Only cancelled, archived or test orders can be deleted. Cancel or archive it first.',
      storeId,
    )
  }
  if (input.confirmNumber !== o.number) {
    throw new OrderNotDeletable(
      'CONFIRM_MISMATCH',
      `Type the order number ${o.number} to delete it.`,
      storeId,
    )
  }
  assertNoGstDocuments(await gstDocuments(tx, storeId, o.id), storeId)
  // Rows of this order written under another store (Claw #2573, 10 Dec 2026) would block the
  // delete through their foreign keys: they go too, unless they must be kept.
  const elsewhere = await orderRowsElsewhere(ctx, o.id)
  const kept = elsewhere.filter((k) => k in KEPT_ELSEWHERE)
  if (kept.length) {
    throw new OrderNotDeletable(
      'ORDER_ROWS_OTHER_STORE',
      `This order has ${kept.map((k) => KEPT_ELSEWHERE[k as keyof typeof KEPT_ELSEWHERE]).join(' and ')} saved under another of your stores, so it can't be deleted here. Archive it instead.`,
      storeId,
    )
  }
  if (elsewhere.length) await purgeOrderRowsElsewhere(ctx, o.id)

  await purgeOrderRows(ctx, [o.id])
  await tx.delete(order).where(and(eq(order.id, o.id), eq(order.storeId, storeId)))
  return {
    id: o.id,
    number: o.number,
    totalPaise: o.totalPaise,
    email: o.email,
    status: o.status,
  }
}

/** The activity log's line for a deleted order: number, total and customer email. */
export function deletedOrderLabel(d: Pick<DeletedOrder, 'number' | 'totalPaise' | 'email'>) {
  const total = formatMoney(d.totalPaise)
  return `#${d.number} · ${total}${d.email ? ` · ${d.email}` : ''}`
}
