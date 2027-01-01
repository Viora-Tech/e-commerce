'use client'

import { TRAFFIC_FILTERS, type TrafficFilter } from '@commerce/core/marketing'
import { CheckIcon, ChevronsUpDown, Cursor } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { RANGE_PILL } from '@/components/analytics/analytics-styles'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'

type AttributionTrafficMenuProps = {
  value: TrafficFilter
  onChange: (next: TrafficFilter) => void
}

/**
 * Shopify's traffic pill on Attribution: All, Marketing (the default), Paid or Organic traffic,
 * each with its line. Every tile, chart and list on the Performance view follows it.
 */
export default function AttributionTrafficMenu({ value, onChange }: AttributionTrafficMenuProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent.traffic)

  // Render logic
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={copy.label} className={RANGE_PILL}>
        <Cursor aria-hidden="true" />
        {copy[value].label}
        <ChevronsUpDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        {TRAFFIC_FILTERS.map((filter) => (
          <DropdownMenuItem
            key={filter}
            className="items-start gap-2"
            onClick={() => onChange(filter)}
          >
            <CheckIcon
              aria-hidden="true"
              className={filter === value ? 'mt-0.5' : 'invisible mt-0.5'}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-body text-foreground">{copy[filter].label}</span>
              <span className="text-caption text-muted-foreground">{copy[filter].body}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
