import 'server-only'
import {
  type LiquidDataSource,
  type LiquidProductData,
  type MarketPricing,
  pricedForMarket,
} from '@commerce/core'
import { approxSize } from './lru-cache'
import { CACHE_TTL_MS, cachedForStore, peekForStore, rememberForStore } from './store-cache'

/**
 * An imported theme's data reads (`LiquidDataSource`) through the render cache: what one
 * section loaded, the next section, page and request reuse until the store changes.
 *
 * Every market of a store shares these reads, whichever domain or subfolder it is on: loading
 * the products is most of what a first view of a market's page waits for, and a store with
 * thirteen market domains used to load them thirteen times. So products are kept in rupees and
 * priced for the page's market on the way out (`pricedForMarket`), and nothing kept here names a
 * host or a currency. Keys carry the market's catalog, which decides the products a read lists.
 * What does name the host (`shop`) and what is the shopper's own (cart, customer) is never kept.
 */

/**
 * A batch read cached item by item: each key is looked up on its own (sharing the key the
 * single read uses), and only the ones not cached yet are loaded, together.
 */
async function cachedBatch<T>(
  storeId: string,
  keys: string[],
  cacheKey: (key: string) => string,
  load: (missing: string[]) => Promise<Map<string, T>>,
  empty: T | null,
): Promise<Map<string, T>> {
  const out = new Map<string, T>()
  const missing: string[] = []
  for (const key of keys) {
    const hit = await peekForStore<T | null>(storeId, cacheKey(key))
    if (hit === undefined) missing.push(key)
    else if (hit !== null) out.set(key, hit)
  }
  if (missing.length === 0) return out
  const loaded = await load(missing)
  for (const key of missing) {
    const found = loaded.get(key) ?? empty
    if (found !== null) out.set(key, found)
    await rememberForStore(storeId, cacheKey(key), found, {
      size: approxSize(found),
      ttlMs: CACHE_TTL_MS,
    })
  }
  return out
}

/** The market a page's theme data is read for. */
export type LiquidDataMarket = {
  /** The same source in rupees (`storeLiquidData` with no pricing): what the shared copy is read from. */
  rupees: LiquidDataSource
  /** Its currency, rate, rounding and fixed prices; null shows rupees. */
  pricing: MarketPricing | null
  /** Its catalog when it sells chosen products only (`requestCatalogId`), as the source's transaction is set. */
  catalogId: string | null
}

/** The theme's data source with every read cached per store version (the cart is not cached). */
export function cachedLiquidData(
  storeId: string,
  source: LiquidDataSource,
  { rupees, pricing, catalogId }: LiquidDataMarket,
): LiquidDataSource {
  const prefix = `liquid-data|${catalogId ? `catalog:${catalogId}|` : ''}`
  const priced = (p: LiquidProductData) => pricedForMarket(p, pricing)
  const pricedAll = (list: LiquidProductData[]) => (pricing ? list.map(priced) : list)
  const pricedMap = <V>(found: Map<string, V>, price: (v: V) => V) =>
    pricing ? new Map([...found].map(([k, v]) => [k, price(v)])) : found
  const read = <T>(key: string, load: () => Promise<T>) =>
    cachedForStore(storeId, `${prefix}${key}`, load)
  const { importedFiles, images, judgeme, collectionsProductHandles } = source
  const { products, collectionsProducts } = rupees
  return {
    ...source,
    product: async (handle) => {
      const found = await read(`p|${handle}`, () => rupees.product(handle))
      return found && priced(found)
    },
    products: products
      ? async (handles) =>
          pricedMap(
            await cachedBatch(storeId, handles, (h) => `${prefix}p|${h}`, products, null),
            priced,
          )
      : undefined,
    collection: (handle) => read(`c|${handle}`, () => source.collection(handle)),
    collectionProducts: async (handle, limit) =>
      pricedAll(
        await read(`cp|${handle}|${limit}`, () => rupees.collectionProducts(handle, limit)),
      ),
    collectionsProducts: collectionsProducts
      ? async (handles, limit) =>
          pricedMap(
            await cachedBatch<LiquidProductData[]>(
              storeId,
              handles,
              (h) => `${prefix}cp|${h}|${limit}`,
              (missing) => collectionsProducts(missing, limit),
              [],
            ),
            pricedAll,
          )
      : undefined,
    collectionsProductHandles: collectionsProductHandles
      ? (handles, limit) =>
          cachedBatch<string[]>(
            storeId,
            handles,
            (h) => `${prefix}cph|${h}|${limit}`,
            (missing) => collectionsProductHandles(missing, limit),
            [],
          )
      : undefined,
    collections: () => read('collections', () => source.collections()),
    relatedProducts: async (productId, limit, intent = 'related') =>
      pricedAll(
        await read(`rel|${productId}|${limit}|${intent}`, () =>
          rupees.relatedProducts(productId, limit, intent),
        ),
      ),
    menu: (handle) => read(`m|${handle}`, () => source.menu(handle)),
    blog: (handle) => read(`b|${handle}`, () => source.blog(handle)),
    page: (handle) => read(`pg|${handle}`, () => source.page(handle)),
    metafields: (ownerType, ownerIds) =>
      read(`mf|${ownerType}|${ownerIds.join(',')}`, () => source.metafields(ownerType, ownerIds)),
    metaobjectsOfType: (type) => read(`mt|${type}`, () => source.metaobjectsOfType(type)),
    metaobjects: (ids) => read(`mo|${ids.join(',')}`, () => source.metaobjects(ids)),
    importedFiles: importedFiles ? () => read('files', importedFiles) : undefined,
    judgeme: judgeme ? () => read('judgeme', judgeme) : undefined,
    images: images
      ? (urls) => cachedBatch(storeId, urls, (u) => `${prefix}img|${u}`, images, null)
      : undefined,
  }
}
