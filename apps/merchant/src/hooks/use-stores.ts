import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/query-client'

export const STORES_KEY = ['mobileAuth', 'stores'] as const

/** The member's stores and the one the app is in (`mobileAuth.stores`). */
export function useStores(enabled = true) {
  return useQuery({
    queryKey: STORES_KEY,
    queryFn: () => api.mobileAuth.stores(),
    enabled,
  })
}

/**
 * Moves the app to another store. Everything cached belongs to the old store, so the cache is
 * dropped and every screen reads again from the new one.
 */
export function useSwitchStore() {
  return useMutation({
    mutationFn: (organizationId: string) => api.mobileAuth.switchStore({ organizationId }),
    onSuccess: async () => {
      queryClient.clear()
      await queryClient.fetchQuery({ queryKey: STORES_KEY, queryFn: () => api.mobileAuth.stores() })
    },
  })
}
