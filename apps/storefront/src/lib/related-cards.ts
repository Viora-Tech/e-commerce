import 'server-only'

import type { CardProduct } from '@commerce/blocks'
import { pickedRecommendationHandlesFor } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { listCardProducts } from './catalog'
import { recommendedProducts } from './recommended-products'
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

/**
 * A Blocks Product grid set to "Closest, in stock only": the list Shopify's own recommendations
 * give (the merchant's picks, then the same brand and kind), sold out ones left out, so a theme
 * brought over keeps the row its shoppers saw.
 */
export async function closestCards(
  tx: StoreTx,
  storeId: string,
  productId: string,
  limit: number,
  pictures?: number,
): Promise<CardProduct[]> {
  const found = await recommendedProducts(tx, storeId, { productId, limit, intent: 'related' })
  const handles = found?.map((p) => p.handle) ?? []
  if (handles.length === 0) return []
  const cards = await listCardProducts(tx, handles.length, undefined, handles, pictures)
  return handles.flatMap((h) => cards.find((c) => c.handle === h) ?? [])
}
