'use client'

import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import type { AddChoice } from '@/lib/own-editor/config'
import SectionIcon from '../customize/section-icon'

type OwnAddMenuProps = {
  label: string
  choices: AddChoice[]
  onPick: (type: string) => void
  /** Indent of the row, in levels (blocks sit under their section). */
  depth?: number | undefined
}

/** Choices by category, in the order they first appear. */
function grouped(choices: AddChoice[]): [string, AddChoice[]][] {
  const map = new Map<string, AddChoice[]>()
  for (const c of choices) map.set(c.category, [...(map.get(c.category) ?? []), c])
  return [...map]
}

/**
 * Layers' "Add section" / "Add block" row: a searchable list of what this place can take
 * (the section configs' categories, a slot's `allow` list), as the Puck editor's picker offers.
 */
export default function OwnAddMenu({ label, choices, onPick, depth = 0 }: OwnAddMenuProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.layers)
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
        <Command>
          <CommandInput placeholder={copy.search} aria-label={copy.search} />
          <CommandList className="max-h-96">
            <CommandEmpty>{copy.none}</CommandEmpty>
            {grouped(choices).map(([category, items]) => (
              <CommandGroup key={category || 'all'} heading={category || undefined}>
                {items.map((c) => (
                  <CommandItem
                    key={c.type}
                    value={c.type}
                    keywords={[c.label, category]}
                    onSelect={() => handlePick(c.type)}
                  >
                    <SectionIcon type={c.type} className="size-4 text-muted-foreground" />
                    <span className="truncate">{c.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
