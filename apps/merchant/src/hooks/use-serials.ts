import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { packId } from '@/lib/pack-serials'
import { queryClient } from '@/lib/query-client'
import { useCan } from './use-member'

const PER_PAGE = 25

/** Every product that uses serial numbers with how many are missing, the missing ones first. */
export function useTrackedVariants(enabled = true) {
  return useQuery({
    queryKey: ['serials', 'products'],
    queryFn: () => api.serials.listProducts({}),
    enabled,
  })
}

/** Units for a typed search: any part of a serial, an order number or a customer. */
export function useSerialSearch(search: string) {
  return useInfiniteQuery({
    queryKey: ['serials', 'search', search],
    enabled: search !== '',
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.serials.list({ search, page: pageParam, perPage: PER_PAGE }, { signal }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

export function useSerialUnit(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['serials', 'unit', id],
    queryFn: () => api.serials.get({ id }),
    enabled,
  })
}

/** The items of a parcel that take a serial; empty when none does, and then nothing changes. */
export function usePackingSerials(orderId: string, parcelId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['serials', 'packing', packId(orderId, parcelId)],
    queryFn: () => api.serials.getForOrder({ orderId, fulfillmentOrderId: parcelId ?? undefined }),
    staleTime: 0,
    enabled,
  })
}

/** Purchase orders that are on their way or came in part. */
export function usePurchaseOrders(enabled = true) {
  return useInfiniteQuery({
    queryKey: ['purchaseOrders', 'open'],
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.purchaseOrders.list({
        statuses: ['ordered', 'partially_received'],
        page: pageParam,
        perPage: PER_PAGE,
      }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

export function usePurchaseOrder(id: string) {
  return useQuery({
    queryKey: ['purchaseOrders', 'get', id],
    queryFn: () => api.purchaseOrders.get({ id }),
    staleTime: 0,
  })
}

/** The name of the place a purchase order goes to. */
export function usePlaceName(id: string | undefined): string {
  const places = useQuery({
    queryKey: ['inventory', 'places'],
    queryFn: () => api.inventory.locations(),
    staleTime: 5 * 60_000,
    enabled: id !== undefined,
  })
  return places.data?.find((l) => l.id === id)?.name ?? ''
}

/** Reading and changing stock both, as for every other stock change in the app. */
export function useCanAddSerials(): boolean {
  const can = useCan()
  return can('inventory.read') && can('inventory.write')
}

/** Everything a saved serial or a receipt shows up in. */
export async function refreshSerials(): Promise<void> {
  await Promise.all(
    [['serials'], ['purchaseOrders'], ['products'], ['inventory', 'code'], ['home', 'todos']].map(
      (queryKey) => queryClient.invalidateQueries({ queryKey }),
    ),
  )
}
