import 'server-only'

import {
  type AccessoriesQuery,
  type AddOnItem,
  type CardProduct,
  pickAccessories,
  ruleFor,
} from '@commerce/blocks'
import { collection, collectionProduct, type StoreTx } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import { getProductByHandle, listCardProducts } from './catalog'
import { collectionCards } from './collections'

/** How far into a collection the Accessories block looks for something that fits. */
const LOOK_AT = 100

const candidate = (card: CardProduct) => ({
  handle: card.handle,
  title: card.title,
  inStock: card.available > 0,
})

/**
 * The accessories a product page offers to tick, best first, with the variants to choose from:
 * the merchant's picks, then what the first fitting rule asks for
 * (`packages/blocks/src/accessory-rules.ts`). Prices are the catalog's own.
 */
export async function accessoriesFor(tx: StoreTx, query: AccessoriesQuery): Promise<AddOnItem[]> {
  const own = await tx
    .select({ handle: collection.handle })
    .from(collectionProduct)
    .innerJoin(collection, eq(collection.id, collectionProduct.collectionId))
    .where(and(eq(collectionProduct.productId, query.productId), eq(collection.status, 'active')))
  const rule = ruleFor(query.rules, {
    title: query.title,
    collections: own.map((c) => c.handle),
  })
  // One transaction runs one query at a time, so these are not a Promise.all.
  const picks = query.picks.length
    ? await listCardProducts(tx, query.picks.length, undefined, query.picks)
    : []
  const alsoFrom = rule?.alsoFrom ? await collectionCards(tx, rule.alsoFrom, LOOK_AT) : []
  const accessories =
    rule && query.collection ? await collectionCards(tx, query.collection, LOOK_AT) : []
  const handles = pickAccessories({
    product: query,
    rule,
    picks: picks.map(candidate),
    alsoFrom: alsoFrom.map(candidate),
    accessories: accessories.map(candidate),
    never: query.never,
    limit: query.limit,
  })

  const items: AddOnItem[] = []
  for (const handle of handles) {
    const product = await getProductByHandle(tx, handle)
    if (!product?.variants.some((v) => v.purchasable)) continue
    items.push({
      id: product.id,
      title: product.title,
      image: product.images.find((i) => !i.contentType?.startsWith('video/')) ?? null,
      variants: product.variants.map((v) => ({
        id: v.id,
        title: v.title,
        pricePaise: v.pricePaise,
        mrpPaise: v.mrpPaise,
        purchasable: v.purchasable,
      })),
    })
  }
  return items
}
