/** SOURCE OF TRUTH: adding files to a product's gallery — WHAT: `addProductMedia`, an append that leaves every other photo and every variant's images alone / WHY: the merchant app adds one photo without saving the whole product form (`setProductMedia`), and its call may be sent twice */
import type { StoreTx } from '@commerce/db'
import { media, product, productMedia } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import { noteProductsChanged } from '../catalog/changes'
import { PRODUCT_MEDIA_MAX } from '../catalog/schemas'
import { CommerceError } from '../errors'
import { USABLE_MEDIA_STATUSES } from './usage'

/**
 * Add files to the end of a product's gallery, in this order, and change nothing else: no photo
 * moves and no variant's own images or main image are touched. All or none: each new id must be a
 * usable file of this store, and the gallery keeps to its limit. An id already in the gallery is
 * skipped, so sending the same call again is safe. The product row is locked, so two calls at the
 * same moment neither add a file twice nor share a position.
 */
export async function addProductMedia(
  tx: StoreTx,
  storeId: string,
  productId: string,
  mediaIds: string[],
): Promise<{ productId: string; added: string[] }> {
  const [row] = await tx
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.id, productId), eq(product.storeId, storeId)))
    .for('update')
  if (!row) throw new CommerceError('NOT_FOUND', 'This product no longer exists', { storeId })
  const gallery = await tx
    .select({ mediaId: productMedia.mediaId, position: productMedia.position })
    .from(productMedia)
    .where(eq(productMedia.productId, productId))
  const held = new Set(gallery.map((g) => g.mediaId))
  const added = [...new Set(mediaIds)].filter((id) => !held.has(id))
  if (added.length === 0) return { productId, added }
  if (gallery.length + added.length > PRODUCT_MEDIA_MAX) {
    throw new CommerceError(
      'BAD_REQUEST',
      `A product holds at most ${PRODUCT_MEDIA_MAX} photos and videos`,
    )
  }
  const usable = await tx
    .select({ id: media.id })
    .from(media)
    .where(
      and(
        inArray(media.id, added),
        eq(media.storeId, storeId),
        inArray(media.status, USABLE_MEDIA_STATUSES),
      ),
    )
  if (usable.length !== added.length) {
    throw new CommerceError('NOT_FOUND', 'This photo is no longer in your files', { storeId })
  }
  const next = gallery.reduce((max, g) => Math.max(max, g.position + 1), 0)
  await tx
    .insert(productMedia)
    .values(added.map((mediaId, i) => ({ storeId, productId, mediaId, position: next + i })))
  await tx.update(product).set({ updatedAt: new Date() }).where(eq(product.id, productId))
  await noteProductsChanged(tx, [productId], storeId)
  return { productId, added }
}
