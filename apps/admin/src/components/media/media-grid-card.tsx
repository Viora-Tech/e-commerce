'use client'

import { Search } from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import EmptyState from '@/components/layout/empty-state'
import InlineState from '@/components/states/inline-state'
import ResourceTablePagination from '@/components/table/resource-table/pagination'
import { filesPageContent } from '@/data/files-page'
import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import { displayName, fileKind, formatBytes } from './file-meta'
import MediaTile, { type MediaTileAction } from './media-tile'
import type { MediaListItem } from './use-media-library-data'

type MediaGridCardProps = {
  items: MediaListItem[]
  total: number
  page: number
  perPage: number
  query: string
  failed: boolean
  onRetry: () => void
  onQueryChange: (q: string) => void
  onPageChange: (page: number) => void
  onPerPageChange: (perPage: number) => void
  /** The same type views and list / grid switch as the table's toolbar. */
  views: ReactNode
  emptyBody: string
  href: (item: MediaListItem) => string
  actions: (item: MediaListItem) => MediaTileAction[]
}

/** The Files grid: the table's toolbar, a tile per file with its ⋯ menu, and the pager, in one card. */
export default function MediaGridCard(props: MediaGridCardProps) {
  // Hooks
  const mediaCopy = useCopy(mediaContent)
  const copy = useCopy(filesPageContent)

  // Render logic
  const metaOf = (item: MediaListItem) =>
    [
      item.size ? formatBytes(item.size) : fileKind(item.contentType),
      mediaCopy.library.used(item.usedBy),
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <div className="overflow-hidden rounded-lg border surface-card">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-1.5">
        {props.views}
        <span aria-hidden="true" className="h-5 w-px bg-line" />
        <label className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-sm px-2">
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            value={props.query}
            onChange={(e) => props.onQueryChange(e.target.value)}
            placeholder={mediaCopy.library.search}
            aria-label={mediaCopy.library.search}
            className="h-7 min-w-32 flex-1 bg-transparent text-caption text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
      </div>
      {props.failed ? (
        <InlineState
          kind="error"
          heading={mediaCopy.library.loadFailed}
          onRetry={props.onRetry}
          className="py-10"
        />
      ) : props.items.length === 0 ? (
        <EmptyState variant="plain" size="lg" body={props.emptyBody} />
      ) : (
        <ul
          aria-label={copy.views.grid}
          className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 lg:grid-cols-5"
        >
          {props.items.map((item) => (
            <MediaTile
              key={item.id}
              item={item}
              wide
              caption={displayName(item) || undefined}
              meta={metaOf(item)}
              actions={props.actions(item)}
              href={props.href(item)}
            />
          ))}
        </ul>
      )}
      {props.total > 0 ? (
        <ResourceTablePagination
          page={props.page}
          perPage={props.perPage}
          total={props.total}
          onPageChange={props.onPageChange}
          onPerPageChange={props.onPerPageChange}
        />
      ) : null}
    </div>
  )
}
