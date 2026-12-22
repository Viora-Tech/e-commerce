import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { homeLocation } from '@/lib/product-edit'
import { queryClient } from '@/lib/query-client'
import type { ProductsListInput } from '@/lib/types'
import { useCan } from './use-member'

/** The Products tabs (Figma V2). */
export type ProductsTab = 'all' | 'low' | 'draft'

const PER_PAGE = 25

/** Each tab as the admin list's own filters, so the counts match the web. */
const FILTERS: Record<ProductsTab, Partial<ProductsListInput>> = {
  all: {},
  low: { stock: 'low' },
  draft: { status: 'draft' },
}

/** Products for one tab and search, 25 at a time; the old rows stay while a new search loads. */
export function useProducts(tab: ProductsTab, search: string) {
  return useInfiniteQuery({
    queryKey: ['products', 'list', tab, search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.products.list({
        ...FILTERS[tab],
        ...(search ? { search } : {}),
        page: pageParam,
        perPage: PER_PAGE,
      }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
    placeholderData: (previous, query) => (query?.queryKey[2] === tab ? previous : undefined),
  })
}

/** The tab counts, and where "low" starts for this store. */
export function useProductStats() {
  return useQuery({ queryKey: ['products', 'stats'], queryFn: () => api.products.stats() })
}

/** One product with its variants, stock and photos; null when it was deleted. */
export function useProduct(id: string) {
  return useQuery({
    queryKey: ['products', 'get', id],
    queryFn: () => api.products.get({ id }),
  })
}

/** Units sold in the last 90 days; asked only when the role may read orders. */
export function useProductSales(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['products', 'sales', id],
    queryFn: () => api.products.sales({ productId: id }),
    enabled,
  })
}

/** Reading and changing stock both: the app never offers a change it cannot show the result of. */
export function useCanEditStock(): boolean {
  const can = useCan()
  return can('inventory.read') && can('inventory.write')
}

/** Looking codes up: for members who may save something on what they find. */
export function useCanScanCodes(): boolean {
  const can = useCan()
  return can('inventory.read') && (can('inventory.write') || can('products.write'))
}

/** The location a stock change from the app lands on; null when none sells online. */
export function useStockLocation(enabled: boolean) {
  return useQuery({
    queryKey: ['inventory', 'locations'],
    queryFn: async () => homeLocation(await api.inventory.locations()),
    staleTime: 5 * 60_000,
    enabled,
  })
}

/** Puts a product on the store or takes it off; only its status is sent. */
export function useSetLive() {
  return useMutation({
    mutationFn: ({ id, live }: { id: string; live: boolean }) =>
      api.products.update({ id, status: live ? 'active' : 'draft' }),
    onSuccess: refreshProducts,
  })
}

/**
 * Deletes a product as the web admin does: one that was ever ordered, carted or reviewed is
 * archived instead. The page leaves first and then reads the lists again (`refreshProducts`), so
 * it never shows "not here any more" for a moment.
 */
export function useDeleteProduct() {
  return useMutation({ mutationFn: (id: string) => api.products.delete({ id }) })
}

/** Everything that shows a product or a stock count is read again. */
export async function refreshProducts(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['products'] }),
    queryClient.invalidateQueries({ queryKey: ['inventory', 'code'] }),
    queryClient.invalidateQueries({ queryKey: ['home', 'todos'] }),
  ])
}
