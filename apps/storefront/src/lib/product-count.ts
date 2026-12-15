import 'server-only'
import { browseProducts } from '@commerce/core'
import { EMPTY_FILTERS } from '@commerce/core/browse'
import type { StoreTx } from '@commerce/db'
import { getCollectionByHandle } from './collections'

/**
 * How many products of a collection are in stock, or how many it has (the Blocks kit's Product
 * count): the same numbers the collection page shows (its "In stock" filter,
 * `filter.v.availability=1`, and its product total), so the number and the page it links to
 * agree. `all` is the whole catalogue. Zero for an unknown collection.
 */
export async function collectionProductCount(
  tx: StoreTx,
  handle: string,
  counts: 'stock' | 'all',
): Promise<number> {
  const found = await getCollectionByHandle(tx, handle)
  if (!found) return 0
  const result = await browseProducts(tx, {
    collectionId: found.id || undefined,
    filters: EMPTY_FILTERS,
    sort: 'title-ascending',
    page: 1,
    perPage: 1,
  })
  return counts === 'all' ? result.facets.inStock + result.facets.outOfStock : result.facets.inStock
}
