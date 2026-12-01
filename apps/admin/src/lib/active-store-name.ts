import 'server-only'
import { getSession } from '@/lib/auth'
import { listStores } from '@/lib/shell-data'

/**
 * The signed-in member's current store name ("Waimers"), for search listing previews; empty when
 * it cannot be read.
 */
export async function activeStoreName(): Promise<string> {
  const [session, stores] = await Promise.all([getSession(), listStores().catch(() => [])])
  const activeId =
    (session?.session as { activeOrganizationId?: string | null } | undefined)
      ?.activeOrganizationId ?? null
  return stores.find((s) => s.id === activeId)?.name ?? ''
}
