'use client'

import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'

/** The gift or add-on products' names by id, for the tabs' selects and rows; empty while loading. */
export function useExtraProducts(ids: readonly string[]): Map<string, string> {
  const { data } = useLoad(
    async () => (ids.length > 0 ? api.quantityBreaks.extraProducts({ ids: [...ids] }) : []),
    [ids.join()],
  )
  return new Map((data ?? []).map((p) => [p.id, p.title]))
}
