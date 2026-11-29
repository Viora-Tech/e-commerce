'use client'

import { ChevronDown, ChevronUpIcon } from '@commerce/ui/icons'
import { type ReactNode, useState } from 'react'
import { layoutContent } from '@/data/layout'
import { useCopy } from '@/hooks/use-copy'

type MoreDetailsProps = {
  /** What opens under the card's first line. */
  children: ReactNode
}

/**
 * "View more details ⌄" under a card's first line: the rest of the card opens above the link,
 * which then reads "View less details ⌃" (Figma "Order page · Right column review").
 */
export default function MoreDetails({ children }: MoreDetailsProps) {
  // Hooks
  const copy = useCopy(layoutContent)
  const [open, setOpen] = useState(false)

  // Render logic
  const Icon = open ? ChevronUpIcon : ChevronDown

  return (
    <div className="flex flex-col gap-3">
      {open ? children : null}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex w-fit items-center gap-1 text-body text-link underline-offset-2 hover:underline"
      >
        {open ? copy.viewLessDetails : copy.viewMoreDetails}
        <Icon className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}
