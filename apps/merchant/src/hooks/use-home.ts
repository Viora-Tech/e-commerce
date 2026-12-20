import { dayKey, startOfDay } from '@commerce/dates'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** Today's figures for Home's big card: sales by hour, orders, visitors and conversion. */
export function useTodayNumbers() {
  const today = dayKey(new Date())
  return useQuery({
    queryKey: ['dashboard', 'analytics', today],
    queryFn: () => api.dashboard.analytics({ from: today, to: today, compare: 'none' }),
    refetchInterval: 60_000,
  })
}

/** The same weekday last week by hour, for "vs last Friday, same time". It no longer changes. */
export function useLastWeekSales() {
  const day = dayKey(startOfDay(new Date(), undefined, -7))
  return useQuery({
    queryKey: ['dashboard', 'lastWeek', day],
    queryFn: () => api.dashboard.analytics({ from: day, to: day, compare: 'none' }),
    staleTime: 60 * 60_000,
  })
}

/**
 * Home's to-do counts: ready to ship (orders tiles), COD still to ship, low on stock, and the
 * booked parcels no courier was asked to fetch. The last two are null when the role may not see them.
 */
export function useHomeTodos() {
  return useQuery({
    queryKey: ['home', 'todos'],
    queryFn: async () => {
      const [tiles, cod, stock, parcels] = await Promise.all([
        api.orders.tiles(),
        api.orders.list({
          view: 'unfulfilled',
          paymentMethod: 'cod',
          status: 'open',
          page: 1,
          perPage: 1,
        }),
        api.products.stats().catch(() => null),
        api.shipments.counts().catch(() => null),
      ])
      return {
        toShip: tiles.readyToShip,
        codToShip: cod.total,
        lowOnStock: stock?.lowStock ?? null,
        toPickUp: parcels?.booked ?? null,
      }
    },
  })
}
