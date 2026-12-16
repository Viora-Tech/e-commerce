import type { ComponentConfig } from '@puckeditor/core'
import KitStockCount, { type KitStockCountProps } from '../components/blocks-kit/kit-stock-count'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { ProductLoader } from '../puck-config'
import { C, kf, kitBlock, segments, text, yesNo } from './blocks-kit-fields'
import type { CollectionLoader } from './library'

/** The most products one count asks the loader for (the Zero Drift strip's limit too). */
export const STOCK_SAMPLE = 250

/**
 * How many products of a collection are in stock: the store's own count when the config has one
 * (the storefront: the collection page's "In stock" number), else counted from the product loader
 * (the editor). Failures count as nothing, so the block hides rather than
 * breaking the page.
 */
export function stockCounter(load: ProductLoader | undefined, count?: ProductCountLoader) {
  return async (collection: string): Promise<number> => {
    if (!collection) return 0
    try {
      if (count) return await count(collection, 'stock')
      if (!load) return 0
      const products = await load({ collectionHandle: collection, limit: STOCK_SAMPLE })
      return products.filter((p) => p.available > 0).length
    } catch {
      return 0
    }
  }
}

/** Every product of a collection: the store's count, else the collection loader's. */
export function productCounter(load: CollectionLoader | undefined, count?: ProductCountLoader) {
  return async (collection: string): Promise<number> => {
    if (!collection) return 0
    try {
      if (count) return await count(collection, 'all')
      if (!load) return 0
      return (await load([collection])).find((c) => c.handle === collection)?.productCount ?? 0
    } catch {
      return 0
    }
  }
}

/** A collection's products in stock now, or all of them, as the store counts them. */
export type ProductCountLoader = (
  collectionHandle: string,
  counts: 'stock' | 'all',
) => Promise<number>

export type StoreLoaders = {
  loadProducts?: ProductLoader | undefined
  loadProductCount?: ProductCountLoader | undefined
  loadCollections?: CollectionLoader | undefined
}

/**
 * The kit's store-data blocks: Product count (a collection's in-stock products, "85 products in
 * stock", or all of them, "34 products").
 */
export function blocksKitStore({ loadProducts, loadProductCount, loadCollections }: StoreLoaders) {
  const inStock = stockCounter(loadProducts, loadProductCount)
  const all = productCounter(loadCollections, loadProductCount)
  return {
    KitStockCount: kitBlock(
      'KitStockCount',
      {
        collection: C(text(kf.stockCollection)),
        counts: C(
          segments(kf.counts, [
            ['stock', kf.inStock],
            ['all', kf.allProducts],
          ]),
        ),
        text: C(text(kf.stockText)),
        icon: C({ type: 'text', label: kf.icon, iconPicker: true }),
        // Added later with no default: a count saved before it draws the same.
        tile: C(yesNo(kf.iconTile)),
        link: C(yesNo(kf.stockLink)),
        strong: C(yesNo(kf.strong)),
      },
      {
        collection: 'all',
        counts: 'stock',
        text: copy.stock.text,
        icon: 'box',
        link: true,
        strong: true,
      },
      (p) => <KitStockCount {...(p as unknown as KitStockCountProps)} />,
      {
        resolveData: async ({ props }) => {
          const handle = String(props.collection ?? '').trim()
          const total = props.counts === 'all' ? await all(handle) : await inStock(handle)
          return { props: { ...props, total }, readOnly: { total: true } }
        },
      },
    ),
  } satisfies Record<string, ComponentConfig>
}
