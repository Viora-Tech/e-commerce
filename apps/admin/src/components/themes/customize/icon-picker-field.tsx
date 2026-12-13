'use client'

import { BLOCKS_ICON_NAMES, BLOCKS_ICONS } from '@commerce/blocks/icon-set'
import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'

type IconPickerFieldProps = {
  id?: string | undefined
  value: string | undefined
  onChange: (icon: string) => void
  readOnly?: boolean | undefined
}

/** `thumbsUp` → `Thumbs up`. */
const nameOf = (key: string) => {
  const words = key.replace(/([A-Z])/g, ' $1').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** One glyph of the Blocks icon set, drawn from its static markup. */
const glyph = (key: string, className: string) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden
    className={className}
    // biome-ignore lint/security/noDangerouslySetInnerHtml: static glyph data from the Blocks icon set
    dangerouslySetInnerHTML={{ __html: BLOCKS_ICONS[key] ?? '' }}
  />
)

/**
 * The Blocks theme's Icon block: picks one glyph of its Hugeicons set from a searchable grid,
 * stored as the glyph's key.
 */
export default function IconPickerField({ id, value, onChange, readOnly }: IconPickerFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.iconPicker)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  // Event handlers
  const handlePick = (key: string) => {
    onChange(key)
    setOpen(false)
    setQuery('')
  }

  // Render logic
  const q = query.trim().toLowerCase()
  const shown = BLOCKS_ICON_NAMES.filter((k) => !q || nameOf(k).toLowerCase().includes(q))
  const current = value && BLOCKS_ICONS[value] ? value : null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        disabled={readOnly}
        className={cn(
          FIELD_CONTROL,
          'flex w-full min-w-0 items-center gap-2 border border-input bg-card text-left hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
        )}
      >
        {current ? glyph(current, 'size-4 shrink-0') : null}
        <span className={cn('min-w-0 flex-1 truncate', !current && 'text-muted-foreground')}>
          {current ? nameOf(current) : copy.placeholder}
        </span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] gap-2 p-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={copy.search}
          aria-label={copy.search}
          className="h-8 text-sm"
        />
        {shown.length === 0 ? (
          <p className="px-1 py-3 text-xs text-muted-foreground">{copy.empty}</p>
        ) : (
          <div className="grid max-h-64 grid-cols-6 gap-1 overflow-y-auto">
            {shown.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handlePick(key)}
                title={nameOf(key)}
                aria-label={nameOf(key)}
                aria-pressed={key === current}
                className={cn(
                  'flex aspect-square items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
                  key === current && 'bg-primary-soft text-primary',
                )}
              >
                {glyph(key, 'size-5')}
              </button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
