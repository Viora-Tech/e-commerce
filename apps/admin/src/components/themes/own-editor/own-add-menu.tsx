'use client'

import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import type { AddChoice } from '@/lib/own-editor/config'
import OwnAddList from './own-add-list'

type OwnAddMenuProps = {
  label: string
  choices: AddChoice[]
  onPick: (type: string) => void
  /** Indent of the row, in levels (blocks sit under their section). */
  depth?: number | undefined
}

/**
 * Layers' "Add section" / "Add block" row: a searchable list of what this place can take
 * (the section configs' categories, a slot's `allow` list), as the Puck editor's picker offers.
 */
export default function OwnAddMenu({ label, choices, onPick, depth = 0 }: OwnAddMenuProps) {
  // Hooks
  const [open, setOpen] = useState(false)

  // Event handlers
  const handlePick = (type: string) => {
    setOpen(false)
    onPick(type)
  }

  // Early returns
  if (choices.length === 0) return null

  // Render logic
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(
          CHROME_FOCUS,
          'flex h-8 w-full items-center gap-2 rounded-lg pr-2 text-left text-caption text-primary hover:bg-muted/60 data-[popup-open]:bg-muted/60',
        )}
        style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
      >
        <Plus aria-hidden className="size-4 shrink-0" />
        {label}
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-72 gap-0 p-0">
        <OwnAddList choices={choices} onPick={handlePick} />
      </PopoverContent>
    </Popover>
  )
}
