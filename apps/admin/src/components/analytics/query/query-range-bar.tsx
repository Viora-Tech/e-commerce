'use client'

import {
  COMPARE_OPTIONS,
  type ParsedQuery,
  type QueryCompare,
  queryDays,
  rangeKeyOf,
  rangeTimes,
  setCompare,
  setRange,
} from '@commerce/core/analytics-query'
import { cn } from '@commerce/ui/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { analyticsContent } from '@/data/analytics'
import { useCopy } from '@/hooks/use-copy'
import type { RangeState } from '@/lib/analytics-range'
import RangePicker from '../range-picker'

type QueryRangeBarProps = {
  query: ParsedQuery
  /** False while the text does not parse. */
  enabled: boolean
  onChange: (next: ParsedQuery) => void
}

/** SINCE / UNTIL or DURING as the Reports range: a quick key when it is one, else the two days. */
function toRange(q: ParsedQuery): RangeState {
  const key = rangeKeyOf(q)
  if (key) return { key }
  const days = queryDays(q)
  return { key: 'custom', from: days.from, to: days.to }
}

/* The select keeps `null` for "nothing chosen", so the No comparison option travels under this
   stand-in. */
const NONE = '__none__'

/** Shopify-style pills above the editor: the date range and Compare, read from and written to the query. */
export default function QueryRangeBar({ query, enabled, onChange }: QueryRangeBarProps) {
  // Hooks
  const copy = useCopy(analyticsContent.query.compare)

  // Event handlers
  const handleRange = (range: RangeState) => {
    if (range.key !== 'custom') {
      const { since, until } = rangeTimes(range.key)
      onChange(setRange(query, since, until))
    } else if (range.from && range.to) {
      onChange(setRange(query, { kind: 'date', iso: range.from }, { kind: 'date', iso: range.to }))
    }
  }

  // Render logic
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2',
        !enabled && 'pointer-events-none opacity-50',
      )}
      aria-disabled={!enabled || undefined}
    >
      <RangePicker value={toRange(query)} onChange={handleRange} />
      <Select
        disabled={!enabled}
        value={query.compare ?? NONE}
        onValueChange={(v) =>
          v !== null && onChange(setCompare(query, v === NONE ? null : (v as QueryCompare)))
        }
      >
        <SelectTrigger size="sm" aria-label={copy.label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{copy.none}</SelectItem>
          {COMPARE_OPTIONS.map((o) => (
            <SelectItem key={o} value={o}>
              {copy[o]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
