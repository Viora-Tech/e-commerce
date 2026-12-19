'use client'

import { THEME_FONT_IDS, THEME_FONTS, type ThemeFontId } from '@commerce/core/theme'
import { ChevronDown } from '@commerce/ui/icons'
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
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'

type FontPickerProps = {
  label: string
  value: ThemeFontId
  /** Headings render the sample larger and bolder. */
  kind: 'heading' | 'body'
  onChange: (id: ThemeFontId) => void
  /** Just the 2rem trigger, its name read out but not shown, no sample (Figma 369:121934). */
  compact?: boolean | undefined
  /** The fonts the theme already uses (heading and body), listed first as "In this theme". */
  inTheme?: readonly ThemeFontId[] | undefined
}

/** The admin loads every curated face from Google Fonts (see ThemeCustomizer) so samples are real. */
const family = (id: ThemeFontId) => ({ fontFamily: `"${THEME_FONTS[id].label}"` })

const ITEM = 'h-8 rounded-md px-2 text-body data-[checked=true]:bg-muted'

/**
 * A font button that opens a 17rem popover (frame 33): a search, then "In this theme" (the fonts
 * in use) and "All fonts", each name set in its own face with a check on the chosen one.
 */
export default function FontPicker({
  label,
  value,
  kind,
  onChange,
  compact,
  inTheme = [],
}: FontPickerProps) {
  // Hooks
  const copy = useCopy(themesContent)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handlePick = (id: ThemeFontId) => {
    onChange(id)
    setOpen(false)
  }

  // Helpers
  const row = (id: ThemeFontId) => (
    <CommandItem
      key={id}
      value={THEME_FONTS[id].label}
      onSelect={() => handlePick(id)}
      data-checked={id === value ? 'true' : undefined}
      className={ITEM}
      style={family(id)}
    >
      {/* The tick on the chosen one is `CommandItem`'s own, from `data-checked`. */}
      <span className="min-w-0 flex-1 truncate">{THEME_FONTS[id].label}</span>
    </CommandItem>
  )

  // Render logic
  const used = [...new Set(inTheme)]
  const rest = THEME_FONT_IDS.filter((id) => !used.includes(id))
  return (
    <div className="flex flex-col gap-1.5">
      {compact ? null : <span className="text-body text-foreground">{label}</span>}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={label}
          className={cn(
            'flex w-full items-center gap-2 rounded-[0.5rem] border border-input bg-input-surface px-2.5 text-left text-foreground shadow-input outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
            compact ? 'h-8 text-caption' : 'h-9 text-body',
          )}
          style={family(value)}
        >
          <span className="min-w-0 flex-1 truncate">{THEME_FONTS[value].label}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-68 p-0">
          <Command className="**:data-[slot=command-input-wrapper]:p-1.5">
            <CommandInput
              placeholder={copy.typography.search}
              aria-label={copy.typography.search}
            />
            <CommandList className="max-h-[min(22rem,var(--available-height))] p-1">
              <CommandEmpty>{copy.typography.noFonts}</CommandEmpty>
              {used.length > 0 ? (
                <CommandGroup heading={copy.typography.inTheme}>{used.map(row)}</CommandGroup>
              ) : null}
              <CommandGroup heading={copy.typography.allFonts}>{rest.map(row)}</CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {compact ? null : (
        <p
          className={
            kind === 'heading'
              ? 'rounded-md bg-muted px-3 py-2 text-xl leading-tight font-semibold text-foreground'
              : 'rounded-md bg-muted px-3 py-2 text-body text-foreground'
          }
          style={family(value)}
        >
          {copy.typography.sample}
        </p>
      )}
    </div>
  )
}
