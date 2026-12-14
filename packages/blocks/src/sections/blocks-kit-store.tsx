import type { ComponentConfig } from '@puckeditor/core'
import KitStockCount, { type KitStockCountProps } from '../components/blocks-kit/kit-stock-count'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { ProductLoader } from '../puck-config'
import { C, kf, kitBlock, text, yesNo } from './blocks-kit-fields'

/** The most products one count asks the loader for (the Zero Drift strip's limit too). */
export const STOCK_SAMPLE = 250

/**
 * How many products of a collection are in stock: the store's own count when the config has one
 * (the storefront: the collection page's "In stock" number), else counted from the product loader
 * (the editor). Failures count as nothing, so the block hides rather than
 * breaking the page.
 */
export function stockCounter(
  load: ProductLoader | undefined,
  count?: ((collectionHandle: string) => Promise<number>) | undefined,
) {
  return async (collection: string): Promise<number> => {
    if (!collection) return 0
    try {
      if (count) return await count(collection)
      if (!load) return 0
      const products = await load({ collectionHandle: collection, limit: STOCK_SAMPLE })
      return products.filter((p) => p.available > 0).length
    } catch {
      return 0
    }
  }
}

/** The kit's store-data blocks: Stock count (in-stock products of a collection). */
export function blocksKitStore(
  loadProducts: ProductLoader | undefined,
  loadStockCount?: ((collectionHandle: string) => Promise<number>) | undefined,
) {
  const count = stockCounter(loadProducts, loadStockCount)
  return {
    KitStockCount: kitBlock(
      'KitStockCount',
      {
        collection: C(text(kf.stockCollection)),
        text: C(text(kf.stockText)),
        icon: C({ type: 'text', label: kf.icon, iconPicker: true }),
        link: C(yesNo(kf.stockLink)),
      },
      { collection: 'all', text: copy.stock.text, icon: 'box', link: true },
      (p) => <KitStockCount {...(p as unknown as KitStockCountProps)} />,
      {
        resolveData: async ({ props }) => ({
          props: { ...props, inStock: await count(String(props.collection ?? '').trim()) },
          readOnly: { inStock: true },
        }),
      },
    ),
  } satisfies Record<string, ComponentConfig>
}
