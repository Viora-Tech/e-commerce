import { notSystemTest, storeLowStockThreshold } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { inventoryAdjustment, inventoryLevel, product, sellableLevel, variant } from '@commerce/db'
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm'

// Stock tiles and the stock movement history for the products screens.

type ProductStats = {
  total: number
  active: number
  draft: number
  /** Selling products with 1 to the store's low-stock threshold units left. */
  lowStock: number
  /** Where "low" starts for this store, so a list's stock words match the count. */
  lowStockThreshold: number
  outOfStock: number
  stockValuePaise: number
}

/** Tiles above the list: counts plus what the stock on hand is worth at cost. */
export async function productStats(tx: StoreTx): Promise<ProductStats> {
  const lowThreshold = await storeLowStockThreshold(tx)
  const [counts] = await tx
    .select({
      total: count(),
      active: sql<number>`count(*) filter (where ${product.status} = 'active')`,
      draft: sql<number>`count(*) filter (where ${product.status} = 'draft')`,
    })
    .from(product)
    .where(notSystemTest)
  const [stock] = await tx
    .select({
      value: sql<number>`coalesce(sum(greatest(0, ${inventoryLevel.onHand}) * coalesce(${variant.costPaise}, ${variant.pricePaise})), 0)`,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(inventoryLevel, and(eq(inventoryLevel.variantId, variant.id), sellableLevel))
    .where(and(isNull(variant.archivedAt), notSystemTest))
  // Each product's sellable units once (archived variants left out; no variant counts as 0),
  // then both stock tiles from that one pass instead of a sub-query per product per tile.
  const perProduct = tx
    .select({
      units:
        sql<number>`coalesce(sum(greatest(0, ${inventoryLevel.onHand} - ${inventoryLevel.reserved})), 0)`.as(
          'units',
        ),
    })
    .from(product)
    .leftJoin(variant, and(eq(variant.productId, product.id), isNull(variant.archivedAt)))
    .leftJoin(inventoryLevel, and(eq(inventoryLevel.variantId, variant.id), sellableLevel))
    .where(notSystemTest)
    .groupBy(product.id)
    .as('per_product')
  const [tiles] = await tx
    .select({
      out: sql<number>`count(*) filter (where ${perProduct.units} = 0)`,
      low: sql<number>`count(*) filter (where ${perProduct.units} between 1 and ${lowThreshold})`,
    })
    .from(perProduct)
  return {
    total: counts?.total ?? 0,
    active: Number(counts?.active ?? 0),
    draft: Number(counts?.draft ?? 0),
    lowStock: Number(tiles?.low ?? 0),
    lowStockThreshold: lowThreshold,
    outOfStock: Number(tiles?.out ?? 0),
    stockValuePaise: Number(stock?.value ?? 0),
  }
}

type AdjustmentRow = {
  id: string
  variantTitle: string
  delta: number
  reason: string
  note: string | null
  /** Who changed it (audit #139); null for orders, imports and older rows. */
  actorName: string | null
  createdAt: Date
}

/** Recent stock movements for one product, newest first. */
export async function productAdjustments(
  tx: StoreTx,
  productId: string,
  limit = 20,
): Promise<AdjustmentRow[]> {
  const rows = await tx
    .select({
      id: inventoryAdjustment.id,
      variantTitle: variant.title,
      delta: inventoryAdjustment.delta,
      reason: inventoryAdjustment.reason,
      note: inventoryAdjustment.note,
      actorName: inventoryAdjustment.actorName,
      createdAt: inventoryAdjustment.createdAt,
    })
    .from(inventoryAdjustment)
    .innerJoin(variant, eq(variant.id, inventoryAdjustment.variantId))
    .where(eq(variant.productId, productId))
    .orderBy(desc(inventoryAdjustment.createdAt))
    .limit(limit)
  return rows
}
