/** SOURCE OF TRUTH: fillMissingSaleCost, backfillMissingSaleCosts
 * WHAT:  Fills `order_line.cost_at_sale_paise` from the variant's cost for lines that sold
 *        while the variant had no cost at all (null), and marks them `cost_estimated`.
 *        A line that already has a cost is never touched; gift cards never get one.
 * WHY:   Live order #2532 (Hitscan Hyperlight X White) sold before the variant had a cost, so
 *        its line saved null and Profit showed a 97% margin even after the cost was entered
 *        (PROFIT_FORMULA counts a missing cost as free goods).
 * WHERE: every write that can give a variant its first cost calls fillMissingSaleCost in the
 *        same transaction (inventory/receiving.ts, inventory/costing.ts, catalog/products.ts,
 *        catalog/bulk-edit.ts); scripts/backfill-sale-costs.ts runs backfillMissingSaleCosts
 *        once per store for orders placed before this existed.
 */
import { orderLine, type StoreTx, variant } from '@commerce/db'
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'

const CHUNK = 500

/** Lines without a cost whose variant has one now (RLS and `storeId`: this store only). */
async function fill(
  tx: StoreTx,
  storeId: string,
  variantIds: readonly string[] | null,
  purchaseOrderId: string | null,
) {
  const rows = await tx
    .update(orderLine)
    .set({
      costAtSalePaise: sql`(select ${variant.costPaise} from ${variant} where ${variant.id} = ${orderLine.variantId})`,
      costEstimated: true,
      costPurchaseOrderId: purchaseOrderId,
    })
    .where(
      and(
        eq(orderLine.storeId, storeId),
        isNull(orderLine.costAtSalePaise),
        eq(orderLine.giftCard, false),
        variantIds ? inArray(orderLine.variantId, [...variantIds]) : undefined,
        inArray(
          orderLine.variantId,
          tx
            .select({ id: variant.id })
            .from(variant)
            .where(and(eq(variant.storeId, storeId), isNotNull(variant.costPaise))),
        ),
      ),
    )
    .returning({ id: orderLine.id })
  return rows.length
}

/**
 * Give these variants' cost to their order lines that sold with none. Call it in the
 * transaction that sets a variant's cost; returns how many lines were filled. Pass the
 * purchase order when its receipt or charges gave the first cost, so "Also update the cost on
 * orders already sold" for that order may move these lines later (past-order-costs.ts); a cost
 * typed on the product leaves it null, and that feature never touches them.
 */
export async function fillMissingSaleCost(
  tx: StoreTx,
  storeId: string,
  variantIds: readonly string[],
  purchaseOrderId: string | null = null,
): Promise<number> {
  const ids = [...new Set(variantIds)]
  let filled = 0
  for (let i = 0; i < ids.length; i += CHUNK) {
    filled += await fill(tx, storeId, ids.slice(i, i + CHUNK), purchaseOrderId)
  }
  return filled
}

/** fillMissingSaleCost for every variant of the store (the one-off for older orders). */
export async function backfillMissingSaleCosts(tx: StoreTx, storeId: string): Promise<number> {
  return fill(tx, storeId, null, null)
}
