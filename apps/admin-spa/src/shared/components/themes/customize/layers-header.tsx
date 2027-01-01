'use client'

import { Search, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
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
 * swaps the name for a search box that filters the layers by name (frame 71); Escape or the cross
 * clears it and brings the name back. Sticks to the top while the tree scrolls.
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
    <header
      className={cn(
        'sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 bg-card',
        searching ? 'px-3' : 'px-4',
      )}
    >
      {searching ? (
        <>
          <Search
            aria-hidden
            className="pointer-events-none absolute left-5 z-10 size-4 text-foreground"
          />
          <Input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={copy.searchLayers}
            aria-label={copy.searchLayers}
            className="h-8 min-w-0 flex-1 pr-9 pl-8 [&::-webkit-search-cancel-button]:hidden"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn(ICON_BUTTON, 'absolute right-3.5 size-6')}
            onClick={handleClose}
            aria-label={copy.closeSearch}
            title={copy.closeSearch}
          >
            <X aria-hidden className="size-3.5" />
          </Button>
        </>
      ) : (
        <>
          <h2 className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold text-foreground">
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
