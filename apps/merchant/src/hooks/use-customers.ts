import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** The Customers tabs (Figma V2); COD risk lists orders, see useRiskOrders. */
export type CustomersTab = 'top' | 'new' | 'risk'

const PER_PAGE = 25

/** Customers for one tab, or for a search across all of them, 25 at a time. */
export function useCustomers(tab: CustomersTab, search: string) {
  const filter = search
    ? { search }
    : tab === 'new'
      ? { segment: 'new' as const, sort: 'recent' as const }
      : { sort: 'spent' as const, minOrders: 1 }
  return useInfiniteQuery({
    queryKey: ['customers', 'list', search ? 'search' : tab, search],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.customers.list({ ...filter, page: pageParam, perPage: PER_PAGE }, { signal }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
    enabled: search !== '' || tab !== 'risk',
  })
}

/** Totals, new in 30 days and the average spend. */
export function useCustomerStats() {
  return useQuery({ queryKey: ['customers', 'stats'], queryFn: () => api.customers.stats() })
}

/** Who bought in the last 7 days, and how many of them had bought before. */
export function useCustomerOverview() {
  return useQuery({ queryKey: ['customers', 'overview'], queryFn: () => api.customers.overview() })
}

/** Open orders with a high risk of coming back; refused when the COD & RTO app is not installed. */
export function useRiskOrders(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['customers', 'risk'],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.codRto.orders({ filter: 'high', openOnly: true, page: pageParam, perPage: PER_PAGE }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
    enabled,
    retry: false,
  })
}

/** One customer with their orders, totals and addresses; null when not found. */
export function useCustomer(id: string) {
  return useQuery({
    queryKey: ['customers', 'get', id],
    queryFn: () => api.customers.get({ id }),
  })
}

/** Their store credit in paise; undefined while unknown. */
export function useCustomerCredit(id: string) {
  return useQuery({
    queryKey: ['customers', 'credit', id],
    queryFn: async () => (await api.storeCredit.get({ customerId: id, limit: 1 })).balancePaise,
    retry: false,
  })
}
