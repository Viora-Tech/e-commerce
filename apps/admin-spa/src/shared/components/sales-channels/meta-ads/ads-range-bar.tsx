'use client'

import type { ReactNode } from 'react'
import DateRangePicker from '@/components/layout/date-range-picker'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy } from '@/hooks/use-copy'
import type { HomeRange } from '@/lib/home-range'
import { ADS_PRESETS, rangeDays } from '@/lib/meta-ads'

type AdsRangeBarProps = {
  range: HomeRange
  onChange: (range: HomeRange) => void
  /** Right side: the counting rule (overview) or buttons (campaigns). */
  end?: ReactNode
  /** Hide "Compare: previous N days" (a campaign page compares in its tiles). */
  hideCompare?: boolean
}

/** Figma 1428:26156: the range picker, what it compares with, and the counting rule. */
export default function AdsRangeBar({ range, onChange, end, hideCompare }: AdsRangeBarProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)

  // Render logic
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <DateRangePicker range={range} presets={ADS_PRESETS} onApply={(r) => onChange(r)} />
        {hideCompare ? null : (
          <span className="text-body text-foreground">{copy.compare(rangeDays(range))}</span>
        )}
      </div>
      {end ?? <span className="text-caption text-muted-foreground">{copy.rule}</span>}
    </div>
  )
}
