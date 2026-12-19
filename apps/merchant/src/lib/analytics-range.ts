import { dayKey, startOfDay } from '@commerce/dates'

export type AnalyticsRange = 'today' | '7d' | '30d' | '90d'

export const ANALYTICS_RANGES: AnalyticsRange[] = ['today', '7d', '30d', '90d']

const DAYS: Record<AnalyticsRange, number> = { today: 1, '7d': 7, '30d': 30, '90d': 90 }

/** The store's calendar days of a range, today included: the same days as in the admin. */
export function rangeDays(range: AnalyticsRange, now: Date = new Date()) {
  return {
    from: dayKey(startOfDay(now, undefined, 1 - DAYS[range])),
    to: dayKey(now),
  }
}

/** One bar of the chart: an hour (0-23), a day, or the first day of a week. */
export type SalesBar = { key: string; kind: 'hour' | 'day' | 'week'; value: number }

const WEEK = 7
/** More daily bars than this are too thin to tap on a phone, so they become weeks. */
const MAX_DAILY = 31

/** The sales series as bars. Weeks count back from today, so the first can be shorter. */
export function salesBars(labels: string[], values: number[], hourly: boolean): SalesBar[] {
  const daily = labels.map((key, i) => ({ key, value: values[i] ?? 0 }))
  if (hourly) return daily.map((b) => ({ ...b, kind: 'hour' as const }))
  if (daily.length <= MAX_DAILY) return daily.map((b) => ({ ...b, kind: 'day' as const }))
  const bars: SalesBar[] = []
  for (let end = daily.length; end > 0; end -= WEEK) {
    const days = daily.slice(Math.max(0, end - WEEK), end)
    const value = days.reduce((sum, d) => sum + d.value, 0)
    bars.unshift({ key: days[0]?.key ?? '', kind: 'week', value })
  }
  return bars
}

/** The bar with the most sales, or -1 when nothing was sold. */
export function bestBar(bars: SalesBar[]): number {
  let best = -1
  let most = 0
  bars.forEach((b, i) => {
    if (b.value > most) {
      most = b.value
      best = i
    }
  })
  return best
}

/** A rounded change in percent, as in the admin; null when there was nothing before. */
export function changePercent(value: number, previous: number | null): number | null {
  if (previous === null || previous <= 0) return null
  return Math.round(((value - previous) / previous) * 100)
}

/** A change between two percentages, in points with one decimal, as in the admin. */
export function changePoints(value: number, previous: number | null): number | null {
  return previous === null ? null : Math.round((value - previous) * 10) / 10
}

/** "+12", "0" or "-3": a change always says which way it went. */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n)
}
