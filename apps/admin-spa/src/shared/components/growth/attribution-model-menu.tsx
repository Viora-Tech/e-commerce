'use client'

import { BarChart3, CheckIcon, ChevronsUpDown } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { RANGE_PILL } from '@/components/analytics/analytics-styles'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'

/**
 * Shopify's "Last non-direct click" pill: a menu headed "Attribution model" with the model
 * ticked and described, and the 30-day window under it. We credit sales by this one model, so
 * it is the only entry (Shopify's other models are not built).
 */
export default function AttributionModelMenu() {
  // Hooks
  const copy = useCopy(growthAttributionContent.model)

  // Render logic
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={copy.title} className={RANGE_PILL}>
        <BarChart3 aria-hidden="true" />
        {copy.rule}
        <ChevronsUpDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{copy.title}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="items-start gap-2" closeOnClick>
          <CheckIcon aria-hidden="true" className="mt-0.5" />
          <span className="flex flex-col gap-0.5">
            <span className="text-body text-foreground">{copy.rule}</span>
            <span className="text-caption text-muted-foreground">{copy.ruleBody}</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <p className="flex flex-col gap-1 px-2 py-1.5 text-caption text-muted-foreground">
          <span>{copy.window}</span>
          <span>{copy.untracked}</span>
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
