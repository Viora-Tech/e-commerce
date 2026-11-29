/** SOURCE OF TRUTH: Social posting's "can this product be posted" check — WHAT: live, has a picture, not sold out (unless on pre-order) / WHY: a post must never advertise a product nobody can buy; checked when a post is made and again just before it publishes */
import { inventoryLevel, media, product, productMedia, type StoreTx, variant } from '@commerce/db'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { PostableProduct } from './stock-rules'

export type LoadedProduct = PostableProduct & {
  handle: string
  title: string
  mediaIds: string[]
  /** The same pictures and videos, in order, with their kind. */
  media: { mediaId: string; kind: 'image' | 'video' }[]
}

/** What `unpostableReason` needs, plus the handle and pictures, read in the store's transaction. */
export async function loadPostableProduct(
  tx: StoreTx,
  productId: string,
): Promise<LoadedProduct | null> {
  const [p] = await tx
    .select({
      handle: product.handle,
      title: product.title,
      status: product.status,
      preorderEnabled: product.preorderEnabled,
      campaignId: product.preorderCampaignId,
    })
    .from(product)
    .where(eq(product.id, productId))
  if (!p) return null
  const variants = await tx
    .select({
      id: variant.id,
      trackInventory: variant.trackInventory,
      hiddenOnStore: variant.hiddenOnStore,
      override: variant.preorderOverride,
    })
    .from(variant)
    .where(and(eq(variant.productId, productId), isNull(variant.archivedAt)))
  const ids = variants.map((v) => v.id)
  const levels = ids.length
    ? await tx
        .select({
          variantId: inventoryLevel.variantId,
          available: sql<number>`sum(${inventoryLevel.onHand} - ${inventoryLevel.reserved})::int`,
        })
        .from(inventoryLevel)
        .where(inArray(inventoryLevel.variantId, ids))
        .groupBy(inventoryLevel.variantId)
    : []
  const stock = new Map(levels.map((l) => [l.variantId, Number(l.available)]))
  const images = await tx
    .select({ mediaId: productMedia.mediaId, contentType: media.contentType })
    .from(productMedia)
    .leftJoin(media, eq(media.id, productMedia.mediaId))
    .where(eq(productMedia.productId, productId))
    .orderBy(productMedia.position)
  const kindOf = (type: string | null) => (type?.startsWith('video/') ? 'video' : 'image')
  return {
    handle: p.handle,
    title: p.title,
    status: p.status,
    preorder: p.preorderEnabled || p.campaignId !== null,
    imageCount: images.length,
    mediaIds: images.map((i) => i.mediaId),
    media: images.map((i) => ({ mediaId: i.mediaId, kind: kindOf(i.contentType) })),
    variants: variants.map((v) => ({
      trackInventory: v.trackInventory,
      available: stock.get(v.id) ?? 0,
      hiddenOnStore: v.hiddenOnStore,
      preorderOff: v.override?.enabled === false,
    })),
  }
}
