'use client'

import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { type ReactNode, useState } from 'react'
import { layoutContent } from '@/data/layout'
import { useCopy } from '@/hooks/use-copy'

type MoreDetailsProps = {
  /** What opens under the card's first line. */
  children: ReactNode
}

/**
 * "View more details ⌄" under a card's first line, the one toggle for every such card (order
 * page side column). The rest of the card glides open above the link (height and fade, 200ms
 * ease-out, so the cards below slide rather than jump), the chevron turns with it, and the link
 * reads "View less details". Reduced motion: it opens at once.
 */
export default function MoreDetails({ children }: MoreDetailsProps) {
  // Hooks
  const copy = useCopy(layoutContent)
  const [open, setOpen] = useState(false)

  // Render logic
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col">
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden opacity-100 transition-[height,opacity] duration-200 ease-out data-[ending-style]:h-0 data-[ending-style]:opacity-0 data-[starting-style]:h-0 data-[starting-style]:opacity-0 motion-reduce:transition-none">
        <div className="flex flex-col gap-3 pb-3">{children}</div>
      </CollapsibleContent>
      <CollapsibleTrigger className="inline-flex w-fit items-center gap-1 text-body text-link underline-offset-2 hover:underline">
        {open ? copy.viewLessDetails : copy.viewMoreDetails}
        <ChevronDown
          className={cn(
            'size-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
    </Collapsible>
  )
}
