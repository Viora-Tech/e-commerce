'use client'

import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { type ReactNode, useState } from 'react'
import { gstSettingsPagesContent } from '@/data/gst-settings-pages'
import { useCopy } from '@/hooks/use-copy'

type MoreOptionsProps = {
  /** Open on arrival, e.g. when a field inside has an error to fix. */
  defaultOpen?: boolean
  children: ReactNode
}

/**
 * "More options ⌄" at the foot of a GST settings card: the rarely used settings (previous
 * system's numbers, barcode, LUT) stay folded until asked for. Same motion as `MoreDetails`.
 */
export default function MoreOptions({ defaultOpen, children }: MoreOptionsProps) {
  // Hooks
  const copy = useCopy(gstSettingsPagesContent)
  const [open, setOpen] = useState(defaultOpen ?? false)

  // Render logic
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col">
      <CollapsibleTrigger className="inline-flex w-fit items-center gap-1 text-body text-link underline-offset-2 hover:underline">
        {open ? copy.fewerOptions : copy.moreOptions}
        <ChevronDown
          className={cn(
            'size-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden opacity-100 transition-[height,opacity] duration-200 ease-out data-[ending-style]:h-0 data-[ending-style]:opacity-0 data-[starting-style]:h-0 data-[starting-style]:opacity-0 motion-reduce:transition-none">
        <div className="flex flex-col gap-4 pt-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
