/** `@/lib/active-store-name` for the SPA: the current store's name from the shell query. */
import { queryClient } from '@spa/lib/query-client'
import { shellQuery } from '@spa/lib/shell-queries'

export async function activeStoreName(): Promise<string> {
  const data = await queryClient.ensureQueryData(shellQuery()).catch(() => null)
  const activeId = data?.session.session.activeOrganizationId ?? null
  return data?.stores.find((s) => s.id === activeId)?.name ?? ''
}
