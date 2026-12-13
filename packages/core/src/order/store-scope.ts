/** SOURCE OF TRUTH: order store-scope guard — WHAT: refuses to place, convert or pay an order that belongs to another store than the transaction's / WHY: 10 Dec 2026 a Claw Gears checkout draft was converted inside a Waimers-scoped webhook transaction and took Waimers' order number #2573 (docs/handoff/changes/2026-12-12-store-scope-order-number.md); RLS alone must not be the only wall */
import type { StoreTx } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { CommerceError } from '../errors'

/** An order row reached from a transaction scoped to a different store. */
export class OrderStoreMismatch extends CommerceError {
  constructor(orderId: string, orderStoreId: string, ctxStoreId: string) {
    super(
      'ORDER_STORE_MISMATCH',
      `order ${orderId} belongs to store ${orderStoreId}, not to the transaction's store ${ctxStoreId}`,
      { storeId: ctxStoreId },
    )
  }
}

/**
 * Throws when `row` (an order read by id) belongs to another store than `ctx.storeId`. Under
 * the `app` role RLS already hides such a row; this catches a connection that bypasses RLS
 * (a superuser or BYPASSRLS login), where a lookup by id alone reaches every store.
 */
export function assertOrderInStore(
  ctx: { storeId: string },
  row: { id: string; storeId: string },
): void {
  if (row.storeId !== ctx.storeId) throw new OrderStoreMismatch(row.id, row.storeId, ctx.storeId)
}

/**
 * Cancel or refund on an order whose payment row was written under another store (Claw #2573,
 * paid through Waimers' webhook on 10 Dec 2026). Money cannot go back from here: the store
 * cannot see that payment, and refunding it would write one store's refund against another's
 * payment. Refund: Later still cancels.
 */
export class OrderPaymentInAnotherStore extends CommerceError {
  constructor(storeId: string) {
    super(
      'ORDER_PAYMENT_OTHER_STORE',
      "This order's payment belongs to another store; choose Refund: Later",
      { storeId },
    )
  }
}

/**
 * True when one of this store's order's payment rows sits in another store
 * (`order_payment_elsewhere`, 0296: it sees past RLS and answers only yes or no).
 */
export async function orderPaymentElsewhere(
  ctx: { storeId: string; tx: StoreTx },
  orderId: string,
): Promise<boolean> {
  const rows = await ctx.tx.execute<{ v: boolean }>(
    sql`select order_payment_elsewhere(${ctx.storeId}::uuid, ${orderId}::uuid) as v`,
  )
  return rows[0]?.v === true
}

/** Throws `OrderPaymentInAnotherStore` when money would go back on such an order. */
export async function assertOrderPaymentInStore(
  ctx: { storeId: string; tx: StoreTx },
  orderId: string,
): Promise<void> {
  if (await orderPaymentElsewhere(ctx, orderId)) throw new OrderPaymentInAnotherStore(ctx.storeId)
}

/** Kinds of an order's rows that can sit in another store (`order_rows_elsewhere`, 0298). */
export type OrderRowElsewhere =
  | 'order_line'
  | 'payment'
  | 'refund'
  | 'fulfillment_order'
  | 'shipment'
  | 'return_request'
  | 'invoice_numbered'
  | 'invoice_draft'
  | 'order_note'
  | 'notification'
  | 'outbox_event'

/**
 * Which kinds of this store's order's rows were written under another store (Claw #2573). The
 * function sees past RLS for this one order only and returns names, never rows.
 */
export async function orderRowsElsewhere(
  ctx: { storeId: string; tx: StoreTx },
  orderId: string,
): Promise<OrderRowElsewhere[]> {
  const rows = await ctx.tx.execute<{ v: OrderRowElsewhere[] | null }>(
    sql`select order_rows_elsewhere(${ctx.storeId}::uuid, ${orderId}::uuid) as v`,
  )
  return rows[0]?.v ?? []
}

/**
 * The order's parcels written under another store come home when they ship from one of this
 * store's locations (`adopt_order_parcels`, 0298). Returns how many are still elsewhere: then
 * the order has parcels this store cannot see, and a second set must never be written.
 */
export async function adoptOrderParcels(
  ctx: { storeId: string; tx: StoreTx },
  orderId: string,
): Promise<number> {
  const rows = await ctx.tx.execute<{ v: number | string | null }>(
    sql`select adopt_order_parcels(${ctx.storeId}::uuid, ${orderId}::uuid) as v`,
  )
  return Number(rows[0]?.v ?? 0)
}

/**
 * Delete order: removes this order's rows that sit in another store
 * (`purge_order_rows_elsewhere`, 0298). The caller has checked the order is deletable and that
 * no order line, return or numbered GST document of it is elsewhere.
 */
export async function purgeOrderRowsElsewhere(
  ctx: { storeId: string; tx: StoreTx },
  orderId: string,
): Promise<void> {
  await ctx.tx.execute(
    sql`select purge_order_rows_elsewhere(${ctx.storeId}::uuid, ${orderId}::uuid)`,
  )
}
