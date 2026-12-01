'use client'

import { CalendarIcon, ChevronDown } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import type { ReactNode } from 'react'
import DateRangePicker from '@/components/layout/date-range-picker'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { comparedSpan, fromHomeRange, type RangeState, toHomeRange } from '@/lib/analytics-range'
import type { HomeRange, RangeCompare } from '@/lib/home-range'
import { RANGE_PILL } from './analytics-styles'

type AnalyticsRangeBarProps = {
  value: RangeState
  onChange: (next: RangeState) => void
  /** Leave out to hide the compare pill (snapshot reports). */
  comparable?: boolean
  /** Buttons on the right of the row (the report page's Controls). */
  actions?: ReactNode
}

const COMPARES: readonly RangeCompare[] = ['none', 'previous', 'year']
const LONG = { day: 'numeric', month: 'short', year: 'numeric' } as const
const SHORT = { day: 'numeric', month: 'short' } as const

/**
 * The row under Shopify's analytics title: the date pill (presets, two months of calendar,
 * Apply), the "compare to" pill showing the compared dates (No comparison, Previous period,
 * Previous year), and the page's own buttons on the right.
 */
export default function AnalyticsRangeBar({
  value,
  onChange,
  comparable = true,
  actions,
}: AnalyticsRangeBarProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const fmt = useFormat()

  // Helpers
  const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    fmt.pattern(new Date(`${iso}T00:00:00`), opts)

  // Event handlers
  const handleApply = (picked: HomeRange) => onChange(fromHomeRange(picked, value.compare))
  const handleCompare = (next: unknown) => {
    if (next !== 'previous' && next !== 'year' && next !== 'none') return
    onChange({ ...value, compare: next === 'previous' ? undefined : next })
  }

  // Render logic
  const compare = value.compare ?? 'previous'
  const span = comparedSpan(value)
  const compareLabel = !span
    ? copy.compare.none
    : span.from === span.to
      ? day(span.from, LONG)
      : `${day(span.from, SHORT)} – ${day(span.to, LONG)}`

  return (
    <div className="flex flex-wrap items-center gap-2">
      <DateRangePicker range={toHomeRange(value)} onApply={handleApply} className={RANGE_PILL} />
      {comparable ? (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={copy.compare.label} className={RANGE_PILL}>
            <CalendarIcon aria-hidden="true" />
            {compareLabel}
            <ChevronDown aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-52">
            <DropdownMenuRadioGroup value={compare} onValueChange={handleCompare}>
              {COMPARES.map((c) => (
                <DropdownMenuRadioItem key={c} value={c} closeOnClick>
                  {copy.compare[c]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {actions ? <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  )
}
