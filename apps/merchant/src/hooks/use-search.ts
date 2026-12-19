import { useInfiniteQuery } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router'
import { useEffect } from 'react'
import { api } from '@/lib/api'
import { rememberSearch } from '@/lib/recent-searches'
import { canSearch } from '@/lib/search-match'
import { useDebounced } from './use-debounced'
import { useCan } from './use-member'
import { useStores } from './use-stores'

const PER_PAGE = 20
/** A search that stays on screen this long was the one meant. */
const REMEMBER_MS = 1500

export type SearchKind = 'orders' | 'customers' | 'products' | 'returns'

type Page = { page: number; perPage: number; search: string }

/*
 * One read per kind, keyed by the words: an answer for older words lands under its own key and is
 * never shown, and its request is stopped. "See all" and "Show more" go on from the same read.
 */
function useGroup<T extends { total: number }>(
  kind: string,
  search: string,
  enabled: boolean,
  read: (input: Page, options: { signal: AbortSignal }) => Promise<T>,
) {
  return useInfiniteQuery({
    queryKey: ['search', kind, search],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      read({ page: pageParam, perPage: PER_PAGE, search }, { signal }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
    enabled,
  })
}

function useOrderSearch(search: string, enabled: boolean) {
  return useGroup('orders', search, enabled, (input, o) => api.orders.list(input, o))
}

function useCustomerSearch(search: string, enabled: boolean) {
  return useGroup('customers', search, enabled, (input, o) => api.customers.list(input, o))
}

function useProductSearch(search: string, enabled: boolean) {
  return useGroup('products', search, enabled, (input, o) => api.products.list(input, o))
}

function useReturnSearch(search: string, enabled: boolean) {
  return useGroup('returns', search, enabled, (input, o) => api.returns.list(input, o))
}

/** Keeps a search that found something: after a moment, or at once when a result is opened. */
function useRememberSearch(store: string | null | undefined, term: string, found: boolean) {
  const focused = useIsFocused()
  useEffect(() => {
    if (!store || !term || !found) return
    const save = () => {
      rememberSearch(store, term).catch(() => undefined)
    }
    if (!focused) {
      save()
      return
    }
    const timer = setTimeout(save, REMEMBER_MS)
    return () => clearTimeout(timer)
  }, [store, term, found, focused])
}

const KINDS: SearchKind[] = ['orders', 'customers', 'products', 'returns']

/**
 * The Search tab: once typing stops, all four kinds for the same words. A kind the role may not
 * read is not asked for and not shown.
 */
export function useSearch(typed: string) {
  const can = useCan()
  const store = useStores().data?.activeOrganizationId
  const settled = useDebounced(typed.trim())
  const term = typed.trim() && canSearch(settled) ? settled : ''
  const on = term !== ''
  const may: Record<SearchKind, boolean> = {
    orders: can('orders.read'),
    customers: can('customers.read'),
    products: can('products.read'),
    returns: can('orders.read'),
  }
  const results = {
    orders: useOrderSearch(term, on && may.orders),
    customers: useCustomerSearch(term, on && may.customers),
    products: useProductSearch(term, on && may.products),
    returns: useReturnSearch(term, on && may.returns),
  }
  const kinds = KINDS.filter((k) => may[k])
  const totals = kinds.map((k) => results[k].data?.pages[0]?.total)
  const sum = totals.reduce<number>((n, t) => n + (t ?? 0), 0)
  useRememberSearch(store, term, sum > 0)
  return { term, kinds, results, totals, sum, store }
}

export type SearchAll = ReturnType<typeof useSearch>['results']
