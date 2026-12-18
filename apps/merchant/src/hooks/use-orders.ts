import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { OrdersListInput } from '@/lib/types'

/** The Orders tabs (Figma P2). */
export type OrdersTab = 'toShip' | 'cod' | 'unpaid' | 'all'

const PER_PAGE = 25

/** Each tab as the admin list's own filters, so the counts match the web. */
const FILTERS: Record<OrdersTab, Partial<OrdersListInput>> = {
  toShip: { view: 'unfulfilled' },
  cod: { paymentMethod: 'cod', status: 'open' },
  unpaid: { view: 'unpaid' },
  all: {},
}

/** Orders for one tab, 25 at a time ("Show more" reads the next page). */
export function useOrders(tab: OrdersTab) {
  return useInfiniteQuery({
    queryKey: ['orders', 'list', tab],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.orders.list({ ...FILTERS[tab], page: pageParam, perPage: PER_PAGE }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

/** One order with its lines, payments, shipment and the customer's order count. */
export function useOrder(id: string) {
  return useQuery({
    queryKey: ['orders', 'get', id],
    queryFn: () => api.orders.get({ id }),
  })
}

/** How many orders wait to ship, for the Orders page eyebrow. */
export function useToShipCount() {
  return useQuery({
    queryKey: ['orders', 'toShipCount'],
    queryFn: () => api.orders.toShipCount(),
  })
}
