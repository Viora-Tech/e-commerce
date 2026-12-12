/** SOURCE OF TRUTH: order store-scope guard — WHAT: refuses to place, convert or pay an order that belongs to another store than the transaction's / WHY: 10 Dec 2026 a Claw Gears checkout draft was converted inside a Waimers-scoped webhook transaction and took Waimers' order number #2573 (docs/handoff/changes/2026-12-12-store-scope-order-number.md); RLS alone must not be the only wall */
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
