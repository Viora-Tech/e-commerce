import { startOfDay } from '@commerce/dates'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { retryUnsure } from '@/lib/api-error'
import { istHour } from '@/lib/format'
import { nextDelivery, restockNow, worthDoing } from '@/lib/home-rules'
import { monthSoFar, monthSpans } from '@/lib/month-so-far'
import { queryClient } from '@/lib/query-client'
import { outstanding } from '@/lib/serial-scan'
import { useTodayNumbers } from './use-home'
import { useMay } from './use-member'
import { useBasketStats } from './use-unfinished'

/** Home's slower figures, asked when their card comes near and kept for some minutes. */

const MINUTE_MS = 60_000
const CARDS_KEY = ['home', 'cards']
/** The most purchase orders one answer can hold. */
const ORDERS_ASK = 100

/** The admin Home's own suggestions, worked out by the server once a day. */
function useHomeCards(enabled: boolean) {
  return useQuery({
    queryKey: CARDS_KEY,
    queryFn: () => api.dashboard.cards(),
    enabled,
    staleTime: 10 * MINUTE_MS,
    retry: retryUnsure,
  })
}

type HomeCards = Awaited<ReturnType<typeof api.dashboard.cards>>

/** "Not now": away at once, and back when the server did not take it. */
export function useDismissCard() {
  return useMutation({
    mutationFn: (key: string) => api.dashboard.dismissCard({ key }),
    onMutate: async (key) => {
      await queryClient.cancelQueries({ queryKey: CARDS_KEY })
      const before = queryClient.getQueryData<HomeCards>(CARDS_KEY)
      queryClient.setQueryData<HomeCards>(CARDS_KEY, (cards) => cards?.filter((c) => c.key !== key))
      return before
    },
    onError: (_err, _key, before) => {
      queryClient.setQueryData(CARDS_KEY, before)
    },
  })
}

/** The stock of now for "runs out": the product page's own read, so that page then opens at once. */
function useRestockProduct(id: string | undefined) {
  return useQuery({
    queryKey: ['products', 'get', id],
    queryFn: () => api.products.get({ id: id ?? '' }),
    enabled: id !== undefined,
    retry: retryUnsure,
  })
}

/**
 * What is worth doing. Which suggestions apply is the server's daily work; the money in baskets
 * and the stock left are read again, since a day-old figure can be wrong by now. A suggestion
 * whose figures did not come is left out.
 */
export function useWorthDoing(inView: boolean) {
  const allowed = useMay('analytics.read')
  const orders = useMay('orders.read')
  const products = useMay('products.read')
  const cards = useHomeCards(allowed && inView)
  const picks = worthDoing(cards.data ?? [], { baskets: orders, products })
  const stats = useBasketStats(7, picks.baskets)
  const product = useRestockProduct(picks.restock?.productId)
  const baskets = picks.baskets && stats.data?.notRecovered ? stats.data : null
  const stock =
    picks.restock && product.data ? restockNow(picks.restock, product.data.variants) : null
  return {
    loading: allowed && !cards.isError && (!cards.data || stats.isLoading || product.isLoading),
    baskets,
    restock: picks.restock && stock ? { card: picks.restock, ...stock } : null,
    weak: picks.weak,
  }
}

/** What sold best in the last 7 days, by money. */
export function useBestSellers(enabled: boolean) {
  return useQuery({
    queryKey: ['dashboard', 'bestSellers'],
    queryFn: async () =>
      (await api.dashboard.charts({ range: 7 })).topProducts.filter((p) => p.units > 0),
    enabled,
    staleTime: 10 * MINUTE_MS,
    retry: retryUnsure,
  })
}

/** Sales of some days; `hours` is filled when it is a single day. */
function useDaysSales(days: { from: string; to: string } | null, enabled: boolean, stale: number) {
  return useQuery({
    queryKey: ['dashboard', 'month', days?.from, days?.to],
    queryFn: async () => {
      const ask = { from: days?.from ?? '', to: days?.to ?? '', compare: 'none' as const }
      const { sales } = (await api.dashboard.analytics(ask)).metrics
      return { total: sales.value, hours: sales.series }
    },
    enabled: enabled && days !== null,
    staleTime: stale,
    retry: retryUnsure,
  })
}

/**
 * This month until now and last month until the same time. Today comes from Home's own big card,
 * so the two always agree. `figures` is null until every part of it is known.
 */
export function useMonthSoFar(enabled: boolean) {
  const spans = monthSpans(new Date())
  const same = spans.sameDay ? { from: spans.sameDay, to: spans.sameDay } : null
  const today = useTodayNumbers(enabled, false)
  const done = useDaysSales(spans.done, enabled, 5 * MINUTE_MS)
  const before = useDaysSales(spans.before, enabled, 60 * MINUTE_MS)
  const sameDay = useDaysSales(same, enabled, 60 * MINUTE_MS)
  const sales = today.data?.metrics.sales
  const known =
    sales && (!spans.done || done.data) && (!spans.before || before.data) && (!same || sameDay.data)
  return {
    spans,
    figures: known
      ? monthSoFar({
          done: done.data?.total ?? 0,
          today: sales.value,
          todayHours: sales.series,
          before: before.data?.total ?? 0,
          sameDayHours: sameDay.data?.hours ?? null,
          hour: istHour(),
        })
      : null,
    failed: today.isError || done.isError || before.isError || sameDay.isError,
  }
}

/**
 * The next purchase order with a date, and its units still to come. The list does not count what
 * was refused at the door, so an order that came in part is read by itself.
 */
export function useStockComing(enabled: boolean) {
  return useQuery({
    queryKey: ['purchaseOrders', 'coming'],
    queryFn: async () => {
      const now = new Date()
      const { rows, total } = await api.purchaseOrders.list({
        statuses: ['ordered', 'partially_received'],
        expectedFrom: startOfDay(now).toISOString(),
        page: 1,
        perPage: ORDERS_ASK,
      })
      const next = total > rows.length ? null : nextDelivery(rows, now)
      if (!next?.expectedAt) return null
      const { id, number, supplierName, expectedAt } = next
      const left =
        next.status === 'ordered'
          ? next.units
          : (await api.purchaseOrders.get({ id })).lines.reduce((n, l) => n + outstanding(l), 0)
      return left > 0 ? { id, number, supplierName, expectedAt, left } : null
    },
    enabled,
    staleTime: 10 * MINUTE_MS,
    retry: retryUnsure,
  })
}
