'use client'

import { Search } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type KeyboardEvent, useState } from 'react'
import SearchField from '@/components/fields/search-field'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type PreviewSearchStripProps = {
  /** The words the search page is previewed with; empty until the products are loaded. */
  value: string
  onChange: (term: string) => void
}

/**
 * The top of Layers on the search page (frame 83): the words the canvas searches for, and
 * "Change", which turns the strip into a field. Enter or Show searches, Escape leaves it.
 */
export default function PreviewSearchStrip({ value, onChange }: PreviewSearchStripProps) {
  // Hooks
  const copy = useCopy(customizeContent.resource)
  const [typed, setTyped] = useState<string | null>(null)

  // Event handlers
  const handleShow = () => {
    const term = typed?.trim()
    if (term) onChange(term)
    setTyped(null)
  }
  const handleKeyDown = (e: KeyboardEvent) => {
    // The editor's own keys (undo, delete, the shortcuts) stay out of the field.
    e.stopPropagation()
    if (e.key === 'Enter') handleShow()
    if (e.key === 'Escape') setTyped(null)
  }

  // Render logic
  if (typed !== null)
    return (
      <div className="mx-2 mb-2 flex items-center gap-1">
        <SearchField
          autoFocus
          size="sm"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={(e) => e.target.select()}
          aria-label={copy.searchFor}
          placeholder={copy.searchFor}
          className="min-w-0 flex-1"
        />
        <Button type="button" variant="ghost" size="xs" onClick={handleShow}>
          {copy.show}
        </Button>
      </div>
    )

  return (
    <div className="mx-2 mb-2 flex min-h-9 items-center gap-2 rounded-md bg-muted py-1 pr-1 pl-2">
      <Search aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
        {value ? copy.previewing(value) : copy.empty}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={copy.changeLabel.search}
        onClick={() => setTyped(value)}
        className="shrink-0"
      >
        {copy.change}
      </Button>
    </div>
  )
}
