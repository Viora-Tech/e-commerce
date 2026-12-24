import { QueryClient } from '@tanstack/react-query'

/**
 * The one query cache of the SPA. Framework-neutral on purpose (query-core, not the React
 * binding): a SolidJS build can hand the same client to @tanstack/solid-query.
 *
 * Admin data changes under the member's feet (new orders), so reads go stale after 30 s and
 * are read again when the tab comes back, like the Next admin's RefreshOnFocus.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: true },
  },
})
