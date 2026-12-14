import 'server-only'
import { browseProducts } from '@commerce/core'
import { EMPTY_FILTERS } from '@commerce/core/browse'
import type { StoreTx } from '@commerce/db'
import { getCollectionByHandle } from './collections'

/**
 * How many products of a collection are in stock (the Blocks kit's Stock count): the same count
 * the collection page's "In stock" filter shows (`filter.v.availability=1`), so the number and
 * the page it links to agree. `all` is the whole catalogue. Zero for an unknown collection.
 */
export async function collectionStockCount(tx: StoreTx, handle: string): Promise<number> {
  const found = await getCollectionByHandle(tx, handle)
  if (!found) return 0
  const result = await browseProducts(tx, {
    collectionId: found.id || undefined,
    filters: EMPTY_FILTERS,
    sort: 'title-ascending',
    page: 1,
    perPage: 1,
  })
  return result.facets.inStock
}
