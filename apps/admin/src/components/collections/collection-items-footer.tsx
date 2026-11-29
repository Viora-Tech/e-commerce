'use client'

import { ChevronLeftIcon, ChevronRightIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'

type CollectionItemsFooterProps = {
  page: number
  pages: number
  onPage: (page: number) => void
  perPage: number
  onPerPage: (n: number) => void
}

const MAX_PER_PAGE = 250

/** Shopify's footer: "60 per page" on the right, with page arrows once there is a second page. */
export default function CollectionItemsFooter({
  page,
  pages,
  onPage,
  perPage,
  onPerPage,
}: CollectionItemsFooterProps) {
  // Hooks
  const { items: copy } = useCopy(collectionDetailContent)
  const [draft, setDraft] = useState(String(perPage))

  // Event handlers
  const handleCommit = () => {
    const n = Math.round(Number(draft))
    if (!Number.isFinite(n) || n < 1) {
      setDraft(String(perPage))
      return
    }
    const next = Math.min(n, MAX_PER_PAGE)
    setDraft(String(next))
    onPerPage(next)
  }

  // Render logic
  return (
    <div className="flex items-center justify-end gap-3 border-line border-t px-4 py-2.5">
      {pages > 1 ? (
        <div className="mr-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copy.previous}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeftIcon aria-hidden />
          </Button>
          <span className="text-caption text-muted-foreground tabular-nums">
            {copy.pageOf(page, pages)}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copy.next}
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
          >
            <ChevronRightIcon aria-hidden />
          </Button>
        </div>
      ) : null}
      <div className="flex items-center gap-2 text-caption text-muted-foreground">
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_PER_PAGE}
          value={draft}
          aria-label={copy.perPageLabel}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={handleCommit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCommit()
          }}
          className="h-8 w-16 text-center tabular-nums"
        />
        <span aria-hidden>{copy.perPage}</span>
      </div>
    </div>
  )
}
