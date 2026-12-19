import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type AnalyticsRange, rangeDays } from '@/lib/analytics-range'
import { api } from '@/lib/api'
import { isUnsure } from '@/lib/api-error'
import { usePolling } from './use-polling'

/** As often as the admin's own live view. */
const LIVE_POLL_MS = 15_000

/** A range's numbers against the same days before it: the admin Home's own procedure. */
export function useRangeNumbers(range: AnalyticsRange) {
  const days = rangeDays(range)
  return useQuery({
    queryKey: ['dashboard', 'range', days.from, days.to],
    queryFn: () => api.dashboard.analytics({ ...days, compare: 'previous' }),
    // The old bars stay, dimmed, until the new range is in.
    placeholderData: keepPreviousData,
  })
}

/** What sold best in a range: the admin Analytics page's own procedure. */
export function useTopProducts(range: AnalyticsRange) {
  return useQuery({
    queryKey: ['analytics', 'overview', range],
    queryFn: () => api.analytics.overview({ range: { key: range } }),
    select: (d) => d.topProducts,
  })
}

/** Visitors, carts and orders right now, asked again while this screen is in front. */
export function useLive(enabled = true) {
  const poll = usePolling(LIVE_POLL_MS)
  return useQuery({
    queryKey: ['analytics', 'live'],
    queryFn: () => api.analytics.live(),
    enabled,
    refetchInterval: (q) => (q.state.error && !isUnsure(q.state.error) ? false : poll),
  })
}

export type LiveNow = NonNullable<ReturnType<typeof useLive>['data']>
export type LiveEvent = LiveNow['events'][number]
