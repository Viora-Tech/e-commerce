/** SOURCE OF TRUTH: Analytics targets — WHAT: which metrics take a target and how progress and status read / WHY: one rule for the API, the dashboard card and the editor's preview */
import type { HomeMetric } from './metrics'

/**
 * The metrics a target can be set on (Shopify's "Create target" metric picker), all computed by
 * the dashboard's own figures. Metrics where less is better (refunds, discounts, abandoned carts)
 * are left out: a target there would read backwards.
 */
export const TARGET_METRICS = [
  'gross',
  'sales',
  'aov',
  'shipping',
  'orders',
  'codShare',
  'returning',
  'sessions',
  'visitors',
  'conversion',
] as const satisfies readonly HomeMetric[]

export type TargetMetric = (typeof TARGET_METRICS)[number]

/** Shopify's "Suggested metrics", first in the picker. */
export const SUGGESTED_TARGET_METRICS: readonly TargetMetric[] = [
  'gross',
  'aov',
  'conversion',
  'orders',
]

/** The picker's groups after the suggestions, as Shopify files them. */
export const TARGET_METRIC_GROUPS = {
  sales: ['gross', 'sales', 'aov', 'shipping'],
  orders: ['orders', 'codShare'],
  customers: ['returning'],
  sessions: ['sessions', 'visitors', 'conversion'],
} as const satisfies Record<string, readonly TargetMetric[]>

/**
 * Metrics that are an average or a rate over the period (AOV, conversion, COD share): their
 * figure does not build up day by day, so they are compared as they stand, not against a pace.
 */
const RATE_METRICS: readonly TargetMetric[] = ['aov', 'conversion', 'codShare']

export function isRateMetric(metric: TargetMetric): boolean {
  return RATE_METRICS.includes(metric)
}

/** `scheduled` is a period that has not started yet ("Not started"); `draft` is the editor's unsaved preview. */
export type TargetStatus = 'draft' | 'scheduled' | 'on_track' | 'behind' | 'achieved' | 'ended'

export type TargetPeriod = { start: string; end: string }

const DAY_MS = 86_400_000

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)
}

/** The calendar month holding `isoDay` (`2026-12-14` → 1 to 31 December). */
export function monthPeriod(isoDay: string): TargetPeriod {
  const [y, m] = isoDay.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const mm = String(m).padStart(2, '0')
  return { start: `${y}-${mm}-01`, end: `${y}-${mm}-${String(last).padStart(2, '0')}` }
}

/** Days from `today` to the period's last day, both counted; 0 once it has ended. */
export function targetDaysLeft(period: TargetPeriod, today: string): number {
  const end = dayNumber(period.end)
  const from = Math.max(dayNumber(today), dayNumber(period.start))
  return Math.max(0, end - from + 1)
}

/** Share of the period gone by the end of `today`, 0 to 1. */
function elapsedShare(period: TargetPeriod, today: string): number {
  const start = dayNumber(period.start)
  const total = dayNumber(period.end) - start + 1
  const gone = Math.min(total, Math.max(0, dayNumber(today) - start + 1))
  return total > 0 ? gone / total : 1
}

/** Progress as a whole percent of the target (may pass 100); null when the target is not positive. */
export function targetProgress(value: number, target: number): number | null {
  if (!(target > 0)) return null
  return Math.floor((value / target) * 100)
}

/**
 * How a target is doing on `today` (an IST day):
 * - before the period: `scheduled`;
 * - reached (a running total at any time, a rate once the period is over): `achieved`;
 * - over and not reached: `ended`;
 * - running: `on_track` when a total is at or ahead of an even pace through the period (a rate
 *   when it already meets the target), else `behind`.
 */
export function targetStatus(input: {
  metric: TargetMetric
  value: number
  target: number
  period: TargetPeriod
  today: string
}): Exclude<TargetStatus, 'draft'> {
  const { metric, value, target, period, today } = input
  if (today < period.start) return 'scheduled'
  const over = today > period.end
  const reached = value >= target
  if (reached && (over || !isRateMetric(metric))) return 'achieved'
  if (over) return 'ended'
  if (isRateMetric(metric)) return reached ? 'on_track' : 'behind'
  return value >= target * elapsedShare(period, today) ? 'on_track' : 'behind'
}
