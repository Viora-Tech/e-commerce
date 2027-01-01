'use client'

import { CheckIcon, ChevronsUpDown } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { RANGE_PILL } from '@/components/analytics/analytics-styles'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'

type AttributionView = 'performance' | 'path'

type AttributionViewMenuProps = {
  value: AttributionView
  onChange: (next: AttributionView) => void
}

const VIEWS: readonly AttributionView[] = ['performance', 'path']

/** Shopify's "Performance ⇕" pill beside the Attribution title: Performance or Path to purchase. */
export default function AttributionViewMenu({ value, onChange }: AttributionViewMenuProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent.views)

  // Render logic
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={copy.label} className={RANGE_PILL}>
        {copy[value]}
        <ChevronsUpDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {VIEWS.map((view) => (
          <DropdownMenuItem key={view} className="gap-2" onClick={() => onChange(view)}>
            <CheckIcon aria-hidden="true" className={view === value ? '' : 'invisible'} />
            {copy[view]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
