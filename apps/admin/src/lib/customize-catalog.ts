import type { CardProduct } from '@commerce/blocks/puck'
import { api } from '@/lib/api-client'

/**
 * SOURCE OF TRUTH: the store's active products as cards for the theme editors (both). Split out of
 * `customize-config.tsx` so a screen that only needs the catalogue does not load every section.
 */
type ListedProduct = Awaited<ReturnType<typeof api.products.list>>['items'][number]

const toCard = (p: ListedProduct): CardProduct => ({
  id: p.id,
  handle: p.handle,
  title: p.title,
  vendor: p.vendor,
  productType: p.productType,
  pricePaise: p.minPricePaise ?? 0,
  mrpPaise: null,
  available: p.available,
  images: p.imageUrl ? [{ url: p.imageUrl, alt: p.title }] : [],
})

let catalog: Promise<CardProduct[]> | null = null

/** Active products as cards, fetched once per editor session; every product block reads from it. */
export function catalogCards(): Promise<CardProduct[]> {
  catalog ??= api.products
    .list({ page: 1, perPage: 100, status: 'active' })
    .then((r) => r.items.map(toCard))
    .catch(() => {
      catalog = null
      return []
    })
  return catalog
}
