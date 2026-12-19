/** SOURCE OF TRUTH: collection members — WHAT: the order of a collection's products, and the writes that add or move its links / WHY: every list of a collection must read in one order */
import { collectionProduct, newId, product, type StoreTx } from '@commerce/db'
import { asc, inArray, max } from 'drizzle-orm'

/**
 * A collection's own order: the position the merchant dragged to, then title, then id, so products
 * that share a position never swap places between two page loads. The query must join `product`.
 */
export const collectionOrder = [
  asc(collectionProduct.position),
  asc(product.title),
  asc(product.id),
] as const

type CollectionLink = { collectionId: string; productId: string }

/**
 * Add products at the end of manual collections, in the order given. A product that is already in
 * a collection keeps its place there. Returns only the links that are new.
 */
export async function appendToCollections(
  tx: StoreTx,
  storeId: string,
  links: CollectionLink[],
): Promise<CollectionLink[]> {
  if (links.length === 0) return []
  const last = await tx
    .select({
      collectionId: collectionProduct.collectionId,
      position: max(collectionProduct.position),
    })
    .from(collectionProduct)
    .where(inArray(collectionProduct.collectionId, [...new Set(links.map((l) => l.collectionId))]))
    .groupBy(collectionProduct.collectionId)
  const next = new Map(last.map((l) => [l.collectionId, (l.position ?? -1) + 1]))
  const rows = links.map(({ collectionId, productId }) => {
    const position = next.get(collectionId) ?? 0
    next.set(collectionId, position + 1)
    return { id: newId(), storeId, collectionId, productId, position }
  })
  return tx.insert(collectionProduct).values(rows).onConflictDoNothing().returning({
    collectionId: collectionProduct.collectionId,
    productId: collectionProduct.productId,
  })
}
