'use client'

import { AiIcon, ChevronDown, Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy } from '@/hooks/use-copy'

type TargetsMenuProps = {
  onCreate: () => void
  onSuggest: () => void
}

/** Shopify's "Try targets" button between ⋯ and New exploration: Create target, Suggested targets. */
export default function TargetsMenu({ onCreate, onSuggest }: TargetsMenuProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
        {copy.tryTargets}
        <ChevronDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onClick={onCreate}>
          <Plus aria-hidden="true" />
          {copy.createTarget}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onSuggest}>
          <AiIcon aria-hidden="true" />
          {copy.suggestedTargets}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
