import { QueryClient } from '@tanstack/solid-query'

/**
 * One cache for the app. Reads stay fresh for 30 s (a tab switch does not refetch every list),
 * and a refused read is not retried three times: the admin shows its error at once.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
  },
})
