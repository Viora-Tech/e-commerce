'use client'

import { Search, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type LayersHeaderProps = {
  /** The open template's name ("Home page"). */
  title: string
  query: string
  onQueryChange: (query: string) => void
}

const ICON_BUTTON = 'size-7 rounded-md text-muted-foreground hover:text-foreground'

/**
 * The Layers panel's head (Figma 682:82056): the template's name and a search icon. The icon
 * swaps the name for a search box that filters the layers by name; Escape or the cross clears
 * it and brings the name back. Sticks to the top while the tree scrolls.
 */
export default function LayersHeader({ title, query, onQueryChange }: LayersHeaderProps) {
  // Hooks
  const copy = useCopy(customizeContent.panels)
  const [searching, setSearching] = useState(false)

  // Event handlers
  const handleClose = () => {
    onQueryChange('')
    setSearching(false)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    handleClose()
  }

  // Render logic
  return (
    <header className="sticky top-0 z-10 flex h-[3.4375rem] shrink-0 items-center gap-2 bg-card px-4 pt-2">
      {searching ? (
        <>
          <Input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={copy.searchLayers}
            aria-label={copy.searchLayers}
            className="h-8 min-w-0 flex-1"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className={ICON_BUTTON}
            onClick={handleClose}
            aria-label={copy.closeSearch}
            title={copy.closeSearch}
          >
            <X aria-hidden className="size-4" />
          </Button>
        </>
      ) : (
        <>
          <h2 className="min-w-0 flex-1 truncate text-base leading-[1.4375rem] font-semibold text-foreground">
            {title}
          </h2>
          <Button
            variant="ghost"
            size="icon-sm"
            className={ICON_BUTTON}
            onClick={() => setSearching(true)}
            aria-label={copy.searchLayers}
            title={copy.searchLayers}
          >
            <Search aria-hidden className="size-4" />
          </Button>
        </>
      )}
    </header>
  )
}
