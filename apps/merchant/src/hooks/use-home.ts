import { dayKey, startOfDay } from '@commerce/dates'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { retryUnsure } from '@/lib/api-error'
import { type NextJob, nextJob } from '@/lib/home-rules'
import { queryClient } from '@/lib/query-client'
import { useMay } from './use-member'
import { useShipmentCounts } from './use-shipments'

const HOUR_MS = 60 * 60_000

/**
 * Today's figures for Home's big card: sales, orders and visits by hour, and who bought. Asked
 * again every minute; whoever only looks along passes `poll` false.
 */
export function useTodayNumbers(enabled = true, poll = true) {
  const today = dayKey(new Date())
  return useQuery({
    queryKey: ['dashboard', 'analytics', today],
    queryFn: () => api.dashboard.analytics({ from: today, to: today, compare: 'none' }),
    refetchInterval: poll ? 60_000 : false,
    enabled,
    retry: retryUnsure,
  })
}

/** The same weekday last week by hour, for "vs last Friday, same time". It no longer changes. */
export function useLastWeekNumbers(enabled = true) {
  const day = dayKey(startOfDay(new Date(), undefined, -7))
  return useQuery({
    queryKey: ['dashboard', 'lastWeek', day],
    queryFn: () => api.dashboard.analytics({ from: day, to: day, compare: 'none' }),
    staleTime: HOUR_MS,
    enabled,
    retry: retryUnsure,
  })
}

/** Orders ready to ship. */
export function useToShip() {
  const allowed = useMay('orders.read')
  return useQuery({
    queryKey: ['home', 'todos', 'toShip'],
    queryFn: async () => (await api.orders.tiles()).readyToShip,
    enabled: allowed,
    retry: retryUnsure,
  })
}

/** Products at or under the store's low line. */
export function useLowOnStock() {
  const allowed = useMay('products.read')
  return useQuery({
    queryKey: ['home', 'todos', 'lowOnStock'],
    queryFn: async () => (await api.products.stats()).lowStock,
    enabled: allowed,
    retry: retryUnsure,
  })
}

/** COD orders still to ship, asked only in a store without the COD & RTO app. */
export function useCodToShip(enabled: boolean) {
  return useQuery({
    queryKey: ['home', 'todos', 'codToShip'],
    queryFn: async () =>
      (
        await api.orders.list({
          view: 'unfulfilled',
          paymentMethod: 'cod',
          status: 'open',
          page: 1,
          perPage: 1,
        })
      ).total,
    enabled,
    retry: retryUnsure,
  })
}

/** The one thing to do next, and whether its figures have come (or will not). */
export function useNextJob(): { job: NextJob | null; settled: boolean } {
  const toShip = useToShip()
  const parcels = useShipmentCounts(useMay('orders.read'))
  return {
    job: nextJob(toShip.data ?? null, parcels.data?.booked ?? null),
    settled: !toShip.isLoading && !parcels.isLoading,
  }
}

/** The three newest orders. */
export function useLatestOrders(enabled: boolean) {
  return useQuery({
    queryKey: ['home', 'latest'],
    queryFn: async () => (await api.orders.list({ page: 1, perPage: 3 })).items,
    enabled,
    retry: retryUnsure,
  })
}

/** Everything Home has on screen is read again; cards nobody came near stay unasked. */
export async function refreshHome(): Promise<void> {
  await Promise.all(
    [
      ['dashboard'],
      ['home'],
      ['orders', 'codToConfirm'],
      ['shipments', 'counts'],
      ['inbox', 'counts'],
      ['returns', 'counts'],
      ['activity'],
      ['analytics', 'live'],
      ['unfinished', 'stats'],
      ['purchaseOrders', 'coming'],
      // The best seller that is running out.
      ['products', 'get'],
    ].map((queryKey) => queryClient.refetchQueries({ queryKey, type: 'active' })),
  )
}
