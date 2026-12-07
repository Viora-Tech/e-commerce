'use client'

import { ChevronDown } from '@commerce/ui/icons'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useEffect, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { listResources, type ResourceKind, type ResourceOption } from '@/lib/customize-resource'

type ResourcePickerProps = {
  kind: ResourceKind
  value: ResourceOption | null
  /** The first ones, listed before anything is typed. */
  options: ResourceOption[]
  onChange: (option: ResourceOption) => void
}

/** How long typing must pause before the server is asked. */
const SEARCH_DELAY_MS = 200

/**
 * Which product, collection or page the preview shows the template with: a searchable list
 * (Figma 1232:163). Typing searches the store on the server, so every product can be picked, not
 * just the first ones.
 */
export default function ResourcePicker({ kind, value, options, onChange }: ResourcePickerProps) {
  // Hooks
  const copy = useCopy(customizeContent.resource)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ResourceOption[] | null>(null)

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults(null)
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      listResources(kind, query).then(
        (rows) => active && setResults(rows),
        () => active && setResults([]),
      )
    }, SEARCH_DELAY_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [open, query, kind])

  // Event handlers
  const handlePick = (option: ResourceOption) => {
    onChange(option)
    setOpen(false)
    setQuery('')
  }

  // Render logic
  const rows = results ?? options
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={copy.label}
        disabled={options.length === 0 && !value}
        className="flex h-[2.375rem] w-56 items-center gap-2 rounded-[0.625rem] bg-muted pr-2.5 pl-3 text-left text-caption text-foreground transition-colors duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none disabled:opacity-50 motion-reduce:transition-none data-[popup-open]:bg-accent"
      >
        <span className="min-w-0 flex-1 truncate">
          {value?.title ?? (options.length === 0 ? copy.empty : copy[kind])}
        </span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="center" className="w-80 max-w-[calc(100vw-2rem)] gap-0 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={copy.search}
            aria-label={copy.search}
          />
          <CommandList>
            <CommandEmpty>{copy.noMatch}</CommandEmpty>
            {rows.map((option) => (
              <CommandItem
                key={option.id}
                value={option.id}
                data-checked={option.id === value?.id ? 'true' : undefined}
                onSelect={() => handlePick(option)}
              >
                <span className="truncate">{option.title}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
