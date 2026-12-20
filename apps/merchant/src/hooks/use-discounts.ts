import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/query-client'

export type DiscountsTab = 'active' | 'scheduled' | 'expired' | 'disabled' | 'all'

const PER_PAGE = 25

/** The discounts of one tab, or of every kind while searching, 25 at a time. */
export function useDiscountList(tab: DiscountsTab, search: string) {
  return useInfiniteQuery({
    queryKey: ['discounts', 'list', search ? 'search' : tab, search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.discounts.list({
        page: pageParam,
        perPage: PER_PAGE,
        ...(search ? { search } : tab === 'all' ? {} : { lifecycle: tab }),
      }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

export function useDiscountStats(enabled = true) {
  return useQuery({
    queryKey: ['discounts', 'stats'],
    queryFn: () => api.discounts.stats(),
    enabled,
  })
}

export function refreshDiscounts(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['discounts'] })
}

/** Is this exact code in the store? Asked after an unclear answer, instead of making it again. */
export async function codeExists(code: string): Promise<boolean> {
  const found = await api.discounts.list({ search: code, page: 1, perPage: 5 })
  return found.items.some((d) => d.code === code)
}
