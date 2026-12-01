'use client'

import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { type ReactNode, useState } from 'react'

type AutopilotConfigPillProps = {
  /** What the pill changes, for screen readers ("Goals"). */
  label: string
  /** The current value on the pill ("4 goals"). */
  value: string
  /** The editor; `close` shuts the popover after a save. */
  children: (close: () => void) => ReactNode
}

/** Shopify's grey value pill on a Configuration row; it opens a small editor for the value. */
export default function AutopilotConfigPill({ label, value, children }: AutopilotConfigPillProps) {
  // Hooks
  const [open, setOpen] = useState(false)

  // Render logic
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`${label}: ${value}`}
        className="inline-flex h-7 max-w-44 cursor-pointer items-center rounded-lg bg-muted px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-accent"
      >
        <span className="truncate">{value}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-3 p-3">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}
