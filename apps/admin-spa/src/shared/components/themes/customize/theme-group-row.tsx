'use client'

import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import type { ReactNode } from 'react'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'

type ThemeGroupRowProps = {
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/**
 * One group of Theme settings, Shopify's accordion (Figma "Editor sidebars · Shopify copy",
 * frames 2 to 4): a 3rem row with the group's name and a chevron, a line under it; open, the row
 * and its settings sit on a muted wash. The panel keeps one group open at a time.
 */
export default function ThemeGroupRow({ title, open, onOpenChange, children }: ThemeGroupRowProps) {
  // Render logic
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      data-theme-group={title}
      className={cn('border-b border-border', open && 'bg-muted/40')}
    >
      <CollapsibleTrigger
        className={cn(
          'group flex h-12 w-full items-center gap-2 px-4 text-left hover:bg-muted/60',
          CHROME_TRANSITION,
          CHROME_FOCUS,
        )}
      >
        <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold text-foreground">
          {title}
        </span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[panel-open]:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-3 px-4 pt-1 pb-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
