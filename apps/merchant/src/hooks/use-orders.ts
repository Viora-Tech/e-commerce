import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { isUnsure } from '@/lib/api-error'
import { filterInput, type OrderFilter } from '@/lib/order-filter'
import type { OrdersListInput } from '@/lib/types'

/** The Orders tabs (Figma V2). */
export const ORDERS_TABS = ['all', 'toShip', 'cod', 'unpaid'] as const
export type OrdersTab = (typeof ORDERS_TABS)[number]

const PER_PAGE = 25

/** Each tab as the admin list's own filters, so the counts match the web. */
const FILTERS: Record<OrdersTab, Partial<OrdersListInput>> = {
  toShip: { view: 'unfulfilled' },
  cod: { paymentMethod: 'cod', status: 'open' },
  unpaid: { view: 'unpaid' },
  all: {},
}

/** Orders for one tab and filter, 25 at a time ("Show more" reads the next page). */
export function useOrders(tab: OrdersTab, filter: OrderFilter) {
  return useInfiniteQuery({
    queryKey: ['orders', 'list', tab, filter],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.orders.list({
        ...FILTERS[tab],
        ...filterInput(filter),
        page: pageParam,
        perPage: PER_PAGE,
      }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

/** How many orders each tab holds; COD has no count of its own on the server, so it asks the list. */
export function useOrderTabCounts() {
  return useQuery({
    queryKey: ['orders', 'tabCounts'],
    queryFn: async (): Promise<Partial<Record<OrdersTab, number>>> => {
      const [tabs, cod] = await Promise.all([
        api.orders.tabCounts(),
        api.orders.list({ ...FILTERS.cod, page: 1, perPage: 1 }),
      ])
      return { all: tabs.all, toShip: tabs.unfulfilled, cod: cod.total, unpaid: tabs.unpaid }
    },
  })
}

/** One order with its lines, payments, shipment and the customer's order count. */
export function useOrder(id: string, enabled = true) {
  return useQuery({
    queryKey: ['orders', 'get', id],
    queryFn: () => api.orders.get({ id }),
    enabled,
  })
}

/** How many orders wait to ship, for the Orders page eyebrow. */
export function useToShipCount() {
  return useQuery({
    queryKey: ['orders', 'toShipCount'],
    queryFn: () => api.orders.toShipCount(),
  })
}

/** Orders read per answer to count what waits for a yes; newest first. */
const CONFIRM_ASK = 100

/**
 * COD orders not shipped yet whose customer has not said yes: the COD & RTO app's own list. Null
 * when that app is not installed or the role may not see it, so nothing about it is shown.
 */
export function useCodToConfirm(enabled = true) {
  return useQuery({
    queryKey: ['orders', 'codToConfirm'],
    enabled,
    queryFn: async () => {
      const ask = (filter: 'pending' | 'unconfirmed') =>
        api.codRto.orders({ filter, openOnly: true, page: 1, perPage: CONFIRM_ASK })
      const lists = await Promise.all([ask('pending'), ask('unconfirmed')]).catch((err) => {
        // A dropped connection is asked again; a refusal is an answer.
        if (isUnsure(err)) throw err
        return null
      })
      if (!lists) return null
      return lists
        .flatMap((l) => l.items)
        .filter((o) => o.fulfillmentStatus === 'unfulfilled')
        .map((o) => o.id)
    },
  })
}
