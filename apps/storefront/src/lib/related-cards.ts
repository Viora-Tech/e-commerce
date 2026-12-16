import 'server-only'

import type { CardProduct } from '@commerce/blocks'
import { pickedRecommendationHandlesFor } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { listCardProducts } from './catalog'
import { relatedHandles } from './related'

/**
 * A Blocks Product grid set to "Related": the merchant's own picks for the product (Search &
 * discovery), then others from its collections, then the store's other products. Close to
 * the older Related products section; the grid leaves the product itself out.
 */
export async function relatedCards(
  tx: StoreTx,
  productId: string,
  limit: number,
  pictures?: number,
): Promise<CardProduct[]> {
  const picked = await pickedRecommendationHandlesFor(tx, productId, 'related')
  const others = await relatedHandles(tx, productId, limit)
  const handles = [...new Set([...picked, ...others])].slice(0, limit)
  const found = handles.length
    ? await listCardProducts(tx, handles.length, undefined, handles, pictures)
    : []
  if (found.length >= limit) return found
  const have = new Set(found.map((p) => p.id))
  const newest = await listCardProducts(tx, limit, undefined, undefined, pictures)
  return [...found, ...newest.filter((p) => !have.has(p.id))].slice(0, limit)
}
