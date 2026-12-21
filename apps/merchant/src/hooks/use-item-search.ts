import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { toItem } from '@/lib/new-code'
import { useDebounced } from './use-debounced'

const HITS = 12

/**
 * Variants by name, variant or SKU, each with the count at this location. Looked up once per pause
 * in typing; an emptied field clears the list at once.
 */
export function useItemSearch(text: string, locationId: string | null) {
  const settled = useDebounced(text.trim())
  const asking = text.trim() === '' ? '' : settled
  const found = useQuery({
    // Under 'products', so a saved count is read again (use-products.ts `refreshProducts`).
    queryKey: ['products', 'items', asking, locationId],
    queryFn: async () => {
      const at = locationId ? { locationId } : {}
      return (await api.inventory.searchVariants({ search: asking, limit: HITS, ...at })).map(
        toItem,
      )
    },
    enabled: asking !== '',
    placeholderData: (before) => (asking ? before : undefined),
  })
  return { asking, found, hits: asking ? (found.data ?? []) : [] }
}
