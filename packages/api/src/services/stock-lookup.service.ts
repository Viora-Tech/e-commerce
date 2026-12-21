/** The merchant app's "Add stock": the variant behind one barcode or SKU, typed or scanned. */
import { itemLabel, notSystemTest } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import {
  media,
  product,
  productMedia,
  sellableStock,
  variant,
  variantComponent,
} from '@commerce/db'
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'

/** Most variants one code may bring back (a barcode shared by a product's sizes). */
const CODE_MATCHES_MAX = 20

/**
 * Live variants whose barcode or SKU is exactly `code`, letter case aside. Stock is what sells
 * online, as on the product page. `madeFrom` is set for a variant made from other items: its
 * count follows theirs, so it has none of its own to add to.
 */
export async function findVariantsByCode(tx: StoreTx, code: string) {
  const wanted = code.trim().toLowerCase()
  const rows = await tx
    .select({
      variantId: variant.id,
      productId: product.id,
      productTitle: product.title,
      variantTitle: variant.title,
      sku: variant.sku,
      barcode: variant.barcode,
      trackInventory: variant.trackInventory,
      trackSerials: product.trackSerials,
      onHand: sellableStock.onHand,
      reserved: sellableStock.reserved,
      imageUrl: sql<string | null>`coalesce((
        select m.url from ${media} m where m.id = ${variant.mediaId}), (
        select m2.url from ${productMedia} pm join ${media} m2 on m2.id = pm.media_id
        where pm.product_id = ${product.id} order by pm.position limit 1))`,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(
      and(
        isNull(variant.archivedAt),
        ne(product.status, 'archived'),
        notSystemTest,
        or(
          sql`lower(trim(${variant.barcode})) = ${wanted}`,
          sql`lower(trim(${variant.sku})) = ${wanted}`,
        ),
      ),
    )
    .orderBy(asc(product.title), asc(variant.position))
    .limit(CODE_MATCHES_MAX)
  if (rows.length === 0) return []
  const parts = await componentsOf(
    tx,
    rows.map((r) => r.variantId),
  )
  return rows.map((r) => {
    const madeFrom = parts.filter((p) => p.bundleId === r.variantId).map(({ bundleId, ...p }) => p)
    return {
      ...r,
      onHand: r.onHand ?? 0,
      reserved: r.reserved ?? 0,
      madeFrom,
      madeFromOthers: madeFrom.length > 0,
    }
  })
}

/** What each of these variants is made from; `label` is empty when that item was deleted. */
async function componentsOf(tx: StoreTx, variantIds: string[]) {
  const rows = await tx
    .select({
      bundleId: variantComponent.variantId,
      quantity: variantComponent.quantity,
      productTitle: product.title,
      variantTitle: variant.title,
    })
    .from(variantComponent)
    .leftJoin(variant, eq(variant.id, variantComponent.componentVariantId))
    .leftJoin(product, eq(product.id, variant.productId))
    .where(inArray(variantComponent.variantId, variantIds))
    .orderBy(asc(variantComponent.id))
  return rows.map(({ productTitle, variantTitle, ...r }) => ({
    ...r,
    label: productTitle === null ? '' : itemLabel(productTitle, variantTitle ?? ''),
  }))
}
