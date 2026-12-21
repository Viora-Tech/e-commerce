import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { retryUnsure } from '@/lib/api-error'
import { queryClient } from '@/lib/query-client'
import type { ReturnsListInput } from '@/lib/return-types'

export type ReturnsTab = 'requested' | 'inProgress' | 'received' | 'done' | 'rto' | 'all'

const PER_PAGE = 25

/** Each tab as the admin list asks for it (apps/admin/src/lib/return-filter.ts). */
const FILTERS: Record<ReturnsTab, Partial<ReturnsListInput>> = {
  requested: { status: ['requested'] },
  inProgress: { status: ['approved', 'in_transit'] },
  received: { status: ['received'] },
  done: { status: ['resolved', 'rejected', 'cancelled'] },
  rto: { kind: 'rto' },
  all: {},
}

/** Returns of one tab, or of every kind while searching, 25 at a time. */
export function useReturnList(tab: ReturnsTab, search: string) {
  return useInfiniteQuery({
    queryKey: ['returns', 'list', search ? 'search' : tab, search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.returns.list({
        ...(search ? { search } : FILTERS[tab]),
        page: pageParam,
        perPage: PER_PAGE,
      }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

export function useReturnCounts(enabled = true) {
  return useQuery({
    queryKey: ['returns', 'counts'],
    queryFn: () => api.returns.counts(),
    enabled,
    retry: retryUnsure,
  })
}

/** One return with its order, photos and what can be refunded; null when it does not exist. */
export function useReturn(id: string) {
  return useQuery({ queryKey: ['returns', 'get', id], queryFn: () => api.returns.get({ id }) })
}

/** The returns of one order, newest first (the row above a chat). */
export function useOrderReturns(orderId: string) {
  return useQuery({
    queryKey: ['returns', 'forOrder', orderId],
    queryFn: () => api.returns.forOrder({ orderId }),
    staleTime: 60_000,
  })
}

/** The swap and its rules; read only for an exchange or a warranty claim. */
export function useAftercare(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['returns', 'aftercare', id],
    queryFn: () => api.aftercare.get({ id }),
    enabled,
  })
}

/** Everything a decision on a return changes is read again: the return, its order, the stock. */
export async function refreshReturns(): Promise<void> {
  await Promise.all(
    [['returns'], ['orders'], ['activity'], ['products'], ['home', 'todos']].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  )
}
