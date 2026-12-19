import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** How many customers the store has, for the Store tab's row; a role that may not see them has none. */
export function useCustomerCount() {
  return useQuery({
    queryKey: ['customers', 'count'],
    queryFn: async () => (await api.customers.stats()).total,
    retry: false,
  })
}
