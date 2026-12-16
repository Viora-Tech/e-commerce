'use client'

import { ChevronRight } from '@commerce/ui/icons'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import type { ReactNode } from 'react'
import { CHROME_FOCUS } from '@/lib/customize-chrome'

type FoldedGroupProps = {
  title: string
  /** What the group is set to now, under the title (Theme settings rows). */
  summary?: string | undefined
  /** Opened from outside as well (a canvas click on a field inside it). */
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
  children: ReactNode
}

/**
 * A less-used group of settings in the right panel (Figma 1229:163, "Color and spacing",
 * "Custom CSS"): a row with a line above and a chevron, closed until the merchant opens it.
 */
export default function FoldedGroup({
  title,
  summary,
  open,
  onOpenChange,
  children,
}: FoldedGroupProps) {
  // Render logic
  return (
    <Collapsible
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange ? { onOpenChange } : {})}
      className="border-t border-border"
      data-folded-group={title}
    >
      <CollapsibleTrigger
        className={`group flex w-full items-center gap-2 rounded-md py-3 text-left ${CHROME_FOCUS}`}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm leading-5 text-foreground">{title}</span>
          {summary ? (
            <span className="truncate text-xs leading-[1.0625rem] text-muted-foreground">
              {summary}
            </span>
          ) : null}
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[panel-open]:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-2.5 pb-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
