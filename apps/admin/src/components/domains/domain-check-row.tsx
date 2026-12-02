'use client'

import { ChevronDown, CircleAlert, CircleCheck, Clock } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { type ReactNode, useState } from 'react'

type DomainCheckRowProps = {
  state: 'done' | 'waiting' | 'failed'
  title: string
  /** A quiet line under the title ("Last checked 1 Dec, 8:01 pm"). */
  caption?: ReactNode
  /** What opens under the row (records, the certificate note, a button). */
  children?: ReactNode
  defaultOpen?: boolean
}

const GLYPH = {
  done: { Icon: CircleCheck, tone: 'text-success' },
  waiting: { Icon: Clock, tone: 'text-warning-foreground dark:text-warning' },
  failed: { Icon: CircleAlert, tone: 'text-destructive' },
} as const

/** One line of the domain checklist (Shopify's DNS, live, certificate rows), opening to its details. */
export default function DomainCheckRow({
  state,
  title,
  caption,
  children,
  defaultOpen = false,
}: DomainCheckRowProps) {
  // Hooks
  // Base UI warns when an uncontrolled Collapsible's default changes, which it does as checks pass.
  const [initialOpen] = useState(defaultOpen)

  // Render logic
  const { Icon, tone } = GLYPH[state]
  const head = (
    <span className="flex min-w-0 items-start gap-2 text-left">
      <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', tone)} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body text-foreground">{title}</span>
        {caption ? <span className="text-caption text-muted-foreground">{caption}</span> : null}
      </span>
    </span>
  )

  if (!children) return <div className="px-2 py-2">{head}</div>

  return (
    <Collapsible defaultOpen={initialOpen}>
      <CollapsibleTrigger className="group/check flex w-full items-start justify-between gap-3 rounded-md px-2 py-2 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {head}
        <ChevronDown
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]/check:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3 px-2 pt-1 pb-3 pl-8">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
