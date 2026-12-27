'use client'

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import type { AddChoice } from '@/lib/own-editor/config'
import SectionIcon from '../customize/section-icon'

type OwnAddListProps = {
  choices: AddChoice[]
  onPick: (type: string) => void
}

/** Choices by category, in the order they first appear. */
function grouped(choices: AddChoice[]): [string, AddChoice[]][] {
  const map = new Map<string, AddChoice[]>()
  for (const c of choices) map.set(c.category, [...(map.get(c.category) ?? []), c])
  return [...map]
}

/** The searchable list of sections or blocks a place can take, grouped by category. */
export default function OwnAddList({ choices, onPick }: OwnAddListProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.layers)

  // Render logic
  return (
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
                onSelect={() => onPick(c.type)}
              >
                <SectionIcon type={c.type} className="size-4 text-muted-foreground" />
                <span className="truncate">{c.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}
