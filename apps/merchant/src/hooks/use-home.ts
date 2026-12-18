import { dayKey } from '@commerce/dates'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** Today's figures for Home's big card: sales, orders, visitors and conversion vs yesterday. */
export function useTodayNumbers() {
  const today = dayKey(new Date())
  return useQuery({
    queryKey: ['dashboard', 'analytics', today],
    queryFn: () => api.dashboard.analytics({ from: today, to: today, compare: 'previous' }),
    refetchInterval: 60_000,
  })
}

/** Home's to-do counts: ready to ship (orders tiles), COD still to ship, out of stock. */
export function useHomeTodos() {
  return useQuery({
    queryKey: ['home', 'todos'],
    queryFn: async () => {
      const [tiles, cod, facts] = await Promise.all([
        api.orders.tiles(),
        api.orders.list({
          view: 'unfulfilled',
          paymentMethod: 'cod',
          status: 'open',
          page: 1,
          perPage: 1,
        }),
        api.dashboard.summaryExtras().catch(() => null),
      ])
      return {
        toShip: tiles.readyToShip,
        codToShip: cod.total,
        outOfStock: facts?.outOfStock ?? null,
      }
    },
  })
}
