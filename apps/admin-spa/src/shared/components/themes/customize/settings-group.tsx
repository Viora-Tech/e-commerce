'use client'

import { ChevronDown } from '@commerce/ui/icons'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import type { ReactNode } from 'react'
import { CHROME_FOCUS } from '@/lib/customize-chrome'

type SettingsGroupProps = {
  title: string
  /** The panel's first group has no line above it. */
  first: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/** A group of settings under its small bold title (frame 59), which folds it. */
export default function SettingsGroup({
  title,
  first,
  open,
  onOpenChange,
  children,
}: SettingsGroupProps) {
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className={first ? '' : 'border-t border-border pt-3.5'}
    >
      <h3>
        <CollapsibleTrigger
          className={`group flex w-full items-center justify-between gap-2 rounded-sm text-left text-caption font-semibold text-foreground ${CHROME_FOCUS}`}
        >
          {title}
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform duration-150 group-data-[panel-open]:rotate-0 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent>
        <div className="flex flex-col gap-3.5 pt-3.5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
