'use client'

import type { MediaReference } from '@commerce/core'
import { ChevronDown } from '@commerce/ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { filesPageContent } from '@/data/files-page'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import MediaFileUsedIn from './media-file-used-in'

type MediaReferencesCellProps = {
  id: string
  /** How many things use the file (the list's `usedBy`). */
  count: number
}

/**
 * The References column (Shopify): "2 places" with a caret; a click lists the products,
 * collections, posts, pages, reviews and themes using the file, read when first opened.
 * Blank for a file nothing uses.
 */
export default function MediaReferencesCell({ id, count }: MediaReferencesCellProps) {
  // Hooks
  const { references: copy } = useCopy(filesPageContent)
  const [rows, setRows] = useState<MediaReference[] | null>(null)
  const [failed, setFailed] = useState(false)

  // Event handlers
  const handleOpenChange = (open: boolean) => {
    if (!open || rows) return
    setFailed(false)
    api.media
      .usedIn({ id })
      .then(setRows)
      .catch(() => setFailed(true))
  }

  // Early returns
  if (count === 0) return null

  // Render logic
  return (
    <Popover onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={copy.open(count)}
            className="relative z-20 inline-flex h-7 items-center gap-1 rounded-sm px-1.5 text-body text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-muted"
          >
            {copy.count(count)}
            <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </button>
        }
      />
      <PopoverContent align="start" className="w-72 p-2" onClick={(e) => e.stopPropagation()}>
        {rows ? (
          <MediaFileUsedIn rows={rows} />
        ) : (
          <p className="px-2 py-1.5 text-caption text-muted-foreground">
            {failed ? copy.failed : copy.loading}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
