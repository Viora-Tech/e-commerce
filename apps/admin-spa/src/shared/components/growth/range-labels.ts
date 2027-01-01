import { comparedSpan, type RangeState, toHomeRange } from '@/lib/analytics-range'
import type { Formatters } from '@/lib/format'

const SHORT = { day: 'numeric', month: 'short' } as const
const LONG = { day: 'numeric', month: 'short', year: 'numeric' } as const

/**
 * The dated legend under Shopify's Growth charts: this range ("1 Nov – 1 Dec 2026") and the one
 * it is compared with ("1–31 Oct 2026"), or null when comparing is off.
 */
export function rangeLabels(
  range: RangeState,
  fmt: Pick<Formatters, 'pattern'>,
): { current: string; previous: string | null } {
  const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    fmt.pattern(new Date(`${iso}T00:00:00`), opts)
  const label = (span: { from: string; to: string }) =>
    span.from === span.to
      ? day(span.from, LONG)
      : `${day(span.from, SHORT)} – ${day(span.to, LONG)}`
  const compared = comparedSpan(range)
  return { current: label(toHomeRange(range)), previous: compared ? label(compared) : null }
}
