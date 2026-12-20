import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** A draft as the store has it now; null once it became an order or was deleted. */
export function useDraft(id: string | null) {
  return useQuery({
    queryKey: ['drafts', 'get', id],
    queryFn: () => api.orders.getDraft({ id: id ?? '' }),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
  })
}
