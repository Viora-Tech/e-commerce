/** SOURCE OF TRUTH: fillMissingSaleCost, backfillMissingSaleCosts
 * WHAT:  Fills `order_line.cost_at_sale_paise` from the variant's cost for lines that sold
 *        while the variant had no cost at all (null), and marks them `cost_estimated`.
 *        A line that already has a cost is never touched; gift cards never get one.
 * WHY:   Live order #2532 (Hitscan Hyperlight X White) sold before the variant had a cost, so
 *        its line saved null and Profit showed a 97% margin even after the cost was entered
 *        (PROFIT_FORMULA counts a missing cost as free goods).
 *        Also refreshes unshipped pre-order lines whose cost is still the estimate copied at
 *        sale (preorder, estimated, no purchase order): the stock they wait for is the one
 *        being costed now, so the old batch's cost must not stay on them (29 Dec 2026: Lofree
 *        Hyzen pre-orders #2646/#2639/#2610 kept the sold-out batch's ₹16,596).
 * WHERE: every write that can give a variant its first cost calls fillMissingSaleCost in the
 *        same transaction (inventory/receiving.ts, inventory/costing.ts, catalog/products.ts,
 *        catalog/bulk-edit.ts); scripts/backfill-sale-costs.ts runs backfillMissingSaleCosts
 *        once per store for orders placed before this existed.
 */
import { orderLine, type StoreTx, variant } from '@commerce/db'
import { and, eq, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm'
import { unitCostSql } from '../inventory/bundle-cost'
import { bundlesUsing } from '../inventory/shared-stock'

const CHUNK = 500

/**
 * A pre-order line still on the cost estimated at sale: no purchase order has costed it and
 * part of it has not shipped. Receiving or costing its stock gives it the real cost.
 */
export function unshippedPreorderEstimate(): SQL {
  return and(
    eq(orderLine.preorder, true),
    eq(orderLine.costEstimated, true),
    isNull(orderLine.costPurchaseOrderId),
    sql`${orderLine.fulfilledQuantity} < ${orderLine.quantity}`,
  ) as SQL
}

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
      costAtSalePaise: unitCostSql(orderLine.variantId),
      costEstimated: true,
      costPurchaseOrderId: purchaseOrderId,
    })
    .where(
      and(
        eq(orderLine.storeId, storeId),
        // No cost yet; or a pre-order's estimate, refreshed only when a purchase order costs it.
        purchaseOrderId
          ? or(isNull(orderLine.costAtSalePaise), unshippedPreorderEstimate())
          : isNull(orderLine.costAtSalePaise),
        sql`${orderLine.costAtSalePaise} is distinct from ${unitCostSql(orderLine.variantId)}`,
        eq(orderLine.giftCard, false),
        variantIds ? inArray(orderLine.variantId, [...variantIds]) : undefined,
        inArray(
          orderLine.variantId,
          tx
            .select({ id: variant.id })
            .from(variant)
            .where(and(eq(variant.storeId, storeId), isNotNull(unitCostSql(variant.id)))),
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
  // A component's first cost can complete its bundles' cost too (inventory/bundle-cost.ts).
  const ids = [...new Set([...variantIds, ...(await bundlesUsing(tx, variantIds))])]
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
