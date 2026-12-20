import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** Where shoppers open the store ("https://www.shop.in"), for links to it. */
export function useStoreOrigin() {
  return useQuery({
    queryKey: ['stores', 'origin'],
    queryFn: async () => {
      const origin: unknown = await api.store.origin()
      return typeof origin === 'string' && origin ? origin.replace(/\/$/, '') : null
    },
    staleTime: 60 * 60_000,
    retry: false,
  })
}

/** The name of the theme shoppers see; not asked for by a role that may not read the store's look. */
export function useLiveThemeName(enabled: boolean) {
  return useQuery({
    queryKey: ['stores', 'theme'],
    queryFn: async () => (await api.themes.list()).find((t) => t.role === 'main')?.name ?? null,
    enabled,
    staleTime: 60 * 60_000,
    retry: false,
  })
}
