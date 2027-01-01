import type { TargetMetric, TargetPeriod } from '@commerce/core/home-metrics'
import { formatMetric, METRIC_META } from '@/components/home/analytics/metric-meta'
import type { Formatters } from '@/lib/format'

/** A target's figure as text: ₹ whole for money, a plain count, or a one-decimal percent. */
export function formatTargetValue(fmt: Formatters, metric: TargetMetric, value: number): string {
  if (METRIC_META[metric].kind === 'count') return fmt.number(value)
  return formatMetric(fmt, metric, value)
}

/** The unit the amount box shows beside the number. */
export function amountUnit(metric: TargetMetric | null): 'money' | 'percent' | 'count' {
  return metric ? METRIC_META[metric].kind : 'count'
}

/** What the merchant typed as the stored value: rupees become paise. */
export function amountToValue(metric: TargetMetric | null, amount: string): number {
  const n = Number(amount.replace(/,/g, ''))
  if (!Number.isFinite(n) || n <= 0) return 0
  return amountUnit(metric) === 'money' ? Math.round(n * 100) : n
}

/** A stored value back as the amount box shows it. */
export function valueToAmount(metric: TargetMetric, value: number): string {
  return String(amountUnit(metric) === 'money' ? value / 100 : value)
}

/** `2026-12` from a period, and the period of a `YYYY-MM` month. */
export function monthKey(period: TargetPeriod): string {
  return period.start.slice(0, 7)
}

/** The middle of the month, so the store's zone never tips it into the month before. */
export function monthDate(key: string): Date {
  return new Date(`${key}-15T12:00:00Z`)
}

/** "Dec" for the default name ("Dec target"). */
export function monthShort(fmt: Formatters, key: string): string {
  return fmt.pattern(monthDate(key), { month: 'short' })
}

/** "Dec 2026" for the card's Time period and the picker's button. */
export function periodLabel(fmt: Formatters, period: TargetPeriod): string {
  return fmt.pattern(monthDate(monthKey(period)), { month: 'short', year: 'numeric' })
}
