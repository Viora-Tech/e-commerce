import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export type ItemFact = { stock: number; imageUrl: string | null }
export type ItemFacts = Record<string, ItemFact | undefined>

/** The most variants `products.pick` looks up in one go. */
const MOST = 100

/** Units that can be sold now and the picture, by variant; empty while unknown. */
export function useItemFacts(variantIds: string[]): ItemFacts {
  const ids = [...new Set(variantIds)].sort().slice(0, MOST)
  const { data } = useQuery({
    queryKey: ['products', 'facts', ids],
    enabled: ids.length > 0,
    placeholderData: (before) => before,
    queryFn: async () => {
      const products = await api.products.pick({ variantIds: ids, limit: 50 })
      const facts: ItemFacts = {}
      for (const p of products)
        for (const v of p.variants) facts[v.id] = { stock: v.available, imageUrl: p.imageUrl }
      return facts
    },
  })
  return data ?? {}
}
