import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { DraftItem } from '@/lib/draft-form'
import { itemName } from '@/lib/product-words'
import { useDebounced } from './use-debounced'

type Hit = Awaited<ReturnType<typeof api.products.searchVariants>>[number]

/** A product that can be put on an order; without a price it cannot be. */
export type VariantHit = Omit<DraftItem, 'pricePaise'> & { pricePaise: number | null }

const HITS = 12

const toHit = (v: Hit): VariantHit => ({
  key: v.variantId,
  name: itemName(v.title, v.variantTitle),
  imageUrl: v.imageUrl,
  pricePaise: v.pricePaise,
  stock: null,
  giftCard: v.giftCard,
  quantity: 1,
  custom: null,
})

export const priced = (hit: VariantHit): DraftItem | null =>
  hit.pricePaise === null ? null : { ...hit, pricePaise: hit.pricePaise }

/** Products by name, variant or SKU. */
function useVariantSearch(search: string) {
  return useQuery({
    queryKey: ['products', 'variants', search],
    queryFn: async () => (await api.products.searchVariants({ search, limit: HITS })).map(toHit),
    enabled: search !== '',
    placeholderData: (before) => (search ? before : undefined),
  })
}

/** What is typed, looked up once per pause; an emptied field clears the list at once. */
export function useTypedSearch(text: string) {
  const settled = useDebounced(text.trim())
  const asking = text.trim() === '' ? '' : settled
  const found = useVariantSearch(asking)
  return { asking, found, hits: asking ? (found.data ?? []) : [] }
}

/** Exactly these, read now (a scanned code's matches). */
export const readVariants = async (ids: string[]): Promise<VariantHit[]> =>
  (await api.products.searchVariants({ ids: ids.slice(0, 50), limit: 50 })).map(toHit)
