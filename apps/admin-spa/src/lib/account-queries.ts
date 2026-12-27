/**
 * What the Account pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/account/**), as React-free query options. Most Account pages read
 * their own data in the browser and need nothing here.
 */
import { api } from '@/lib/api-client'
import { queryKeys } from './query-keys'

/** What this server offers (My reports exists only where it takes bug reports). */
export function serverConfigQuery() {
  return {
    queryKey: queryKeys.account.serverConfig,
    queryFn: () => api.store.serverConfig(undefined),
    staleTime: 5 * 60_000,
  }
}
