/** What Create order reads before it renders (`orders/drafts/new/page.tsx`). */
import { draftForCustomer } from '@/components/drafts/draft-form-state'
import { api } from '@/lib/api-client'
import { queryKeys } from './query-keys'

/** Create order: `?customer=<id>` starts the draft with that customer filled in. */
export function newDraftQuery(customerId: string | undefined) {
  return {
    queryKey: [...queryKeys.drafts.newPage, customerId ?? null] as const,
    queryFn: async () => {
      const found = customerId
        ? await api.customers.get({ id: customerId }).catch(() => null)
        : null
      return { initial: found ? draftForCustomer(found) : undefined }
    },
  }
}
