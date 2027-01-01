import { calendarDayOf } from '@commerce/dates'
import type { Formatters } from '@/lib/format'

const SHORT_DATE = { day: 'numeric', month: 'short' } as const

/**
 * The courier's expected delivery day as "30 Nov", or null when it cannot be read.
 *
 * `shipment.tracking.expectedDate` is courier data: rows stored before 28 Nov 2026 hold
 * RapidShyp's raw "30-11-2026", and `fmt.pattern` of that threw "Invalid time value", which took
 * down the whole order page (#2503). Read through `calendarDayOf` (day first too) and shown at
 * midday UTC so the day never slips across midnight in the store's zone.
 */
export function expectedDayLabel(raw: unknown, fmt: Pick<Formatters, 'pattern'>): string | null {
  const day = calendarDayOf(raw)
  return day ? fmt.pattern(`${day}T12:00:00Z`, SHORT_DATE) : null
}
