'use client'

import { ImageIcon, Video } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import type { ActionItem } from '@/components/layout/action-menu'
import FallbackImage from '@/components/layout/fallback-image'
import type { FilterGroup } from '@/components/table/filter-panel'
import ResourceTable, {
  type ResourceColumnSpec,
  type TableSort,
} from '@/components/table/resource-table'
import RowMenu from '@/components/table/row-menu'
import { filesPageContent } from '@/data/files-page'
import { useCopy } from '@/hooks/use-copy'
import { formatDateTime } from '@/lib/format-date'
import { contentTypeOf, displayName, fileKind, fileName, formatBytes } from './file-meta'
import MediaAltCell from './media-alt-cell'
import MediaReferencesCell from './media-references-cell'
import MediaRowIcons from './media-row-icons'
import { tileImageUrls } from './tile-sources'
import type { MediaListItem } from './use-media-library-data'

type MediaFileTableProps = {
  items: MediaListItem[]
  total: number
  page: number
  perPage: number
  query: string
  loading: boolean
  failed: boolean
  onRetry: () => void
  onQueryChange: (q: string) => void
  onPageChange: (page: number) => void
  onPerPageChange: (perPage: number) => void
  /** The type views and the list / grid switch, drawn first in the toolbar. */
  views: ReactNode
  filterGroups: FilterGroup[]
  onClearAll: () => void
  /** The server-side sort; null is newest first. */
  sort: TableSort | null
  onSortChange: (sort: TableSort | null) => void
  /** Filters or a search are on: an empty table says "no match" rather than "no files". */
  filtered: boolean
  emptyBody: string
  href: (item: MediaListItem) => string
  actions: (item: MediaListItem) => ActionItem[]
  /** Images only: opens Replace for the row. */
  onReplace: (item: MediaListItem) => void
  onAltSaved: (id: string, alt: string | null) => void
  onBulkMove: (ids: string[], clear: () => void) => void
  onBulkDelete: (ids: string[], clear: () => void) => void
}

const DEFAULT_SORT: TableSort = { id: 'date', desc: true }

/** The extension Shopify greys after the name (".png"), when the name does not end with it. */
function extensionOf(item: MediaListItem, name: string): string {
  const ext =
    fileName(item.key ?? item.url)
      .split('.')
      .pop()
      ?.toLowerCase() ?? ''
  if (!ext || ext.length > 5 || name.toLowerCase().endsWith(`.${ext}`)) return ''
  return `.${ext}`
}

/**
 * Shopify's Files table on the shared ResourceTable: preview and file name, alt text (edited in
 * place), date added, size and references, a hover pair of Replace and Copy link, the ⋯ menu,
 * and the bulk bar's Move to and Delete when rows are ticked.
 */
export default function MediaFileTable(props: MediaFileTableProps) {
  // Hooks
  const copy = useCopy(filesPageContent)

  // Render logic
  const columns: ResourceColumnSpec<MediaListItem>[] = [
    {
      id: 'name',
      title: copy.columns.name,
      sortValue: (i) => (displayName(i) || i.url).toLowerCase(),
      sortLabels: { asc: copy.sort.az, desc: copy.sort.za, first: 'asc' },
      hideable: false,
      className: 'w-[34%]',
      minWidth: 16,
      render: (item) => <NameCell item={item} />,
    },
    {
      id: 'alt',
      title: copy.columns.alt,
      className: 'w-[22%]',
      minWidth: 12,
      render: (item) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: keeps a click in the field from opening the file.
        // biome-ignore lint/a11y/useKeyWithClickEvents: the field inside handles the keyboard.
        <span className="block" onClick={(e) => e.stopPropagation()}>
          <MediaAltCell
            key={`${item.id}-${item.alt ?? ''}`}
            id={item.id}
            name={displayName(item)}
            alt={item.alt}
            onSaved={props.onAltSaved}
          />
        </span>
      ),
    },
    {
      id: 'date',
      title: copy.columns.date,
      sortValue: (i) => new Date(i.createdAt),
      sortLabels: { desc: copy.sort.newest, asc: copy.sort.oldest, first: 'desc' },
      render: (item) => (
        <span className="text-body text-foreground tabular-nums">
          {formatDateTime(item.createdAt)}
        </span>
      ),
    },
    {
      id: 'size',
      title: copy.columns.size,
      align: 'end',
      sortValue: (i) => i.size ?? 0,
      sortLabels: { desc: copy.sort.largest, asc: copy.sort.smallest, first: 'desc' },
      render: (item) => (
        <span className="text-body text-foreground tabular-nums">
          {item.size ? formatBytes(item.size) : ''}
        </span>
      ),
    },
    {
      id: 'references',
      title: copy.columns.references,
      render: (item) => <MediaReferencesCell id={item.id} count={item.usedBy} />,
    },
    {
      id: 'type',
      title: copy.columns.type,
      render: (item) => (
        <span className="text-body text-muted-foreground">
          {fileKind(contentTypeOf(item.contentType, item.key ?? item.url))}
        </span>
      ),
    },
  ]

  return (
    <ResourceTable<MediaListItem>
      resourceName={copy.resource}
      columns={columns}
      items={props.items}
      getId={(i) => i.id}
      href={props.href}
      loading={props.loading}
      error={props.failed ? { onRetry: props.onRetry } : undefined}
      query={props.query}
      onQueryChange={props.onQueryChange}
      views={props.views}
      filterGroups={props.filterGroups}
      onClearAll={props.onClearAll}
      page={props.page}
      perPage={props.perPage}
      total={props.total}
      onPageChange={props.onPageChange}
      onPerPageChange={props.onPerPageChange}
      defaultSort={DEFAULT_SORT}
      sort={props.sort}
      onSortChange={props.onSortChange}
      defaultHidden={['type']}
      columnsStorageKey="files-columns"
      rowActions={(item) => <RowMenu items={props.actions(item)} />}
      rowIconCells={{
        count: 2,
        render: (item) => (
          <MediaRowIcons
            url={item.url}
            onReplace={
              contentTypeOf(item.contentType, item.key ?? item.url)?.startsWith('image/')
                ? () => props.onReplace(item)
                : undefined
            }
          />
        ),
      }}
      bulkActions={(ids, clear) => (
        <>
          <Button variant="outline" size="sm" onClick={() => props.onBulkMove(ids, clear)}>
            {copy.bulk.moveTo}
          </Button>
          <Button variant="destructive" size="sm" onClick={() => props.onBulkDelete(ids, clear)}>
            {copy.bulk.delete}
          </Button>
        </>
      )}
      empty={{ heading: props.emptyBody }}
      noResults={
        props.filtered
          ? { heading: copy.filters.noResults, body: copy.filters.noResultsBody }
          : undefined
      }
    />
  )
}

/** The first column: a 2.5rem preview, then the name with its extension in grey. */
function NameCell({ item }: { item: MediaListItem }) {
  // Hooks
  const { row: copy } = useCopy(filesPageContent)

  // Render logic
  const name = displayName(item)
  const ext = extensionOf(item, name)
  const video = contentTypeOf(item.contentType, item.url)?.startsWith('video/') ?? false
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted">
        {video ? (
          <Video className="size-4 text-muted-foreground" aria-hidden />
        ) : (
          <FallbackImage
            src={tileImageUrls(item, 160)[0]}
            alt={item.alt ?? ''}
            className="size-full object-cover"
            fallback={<ImageIcon className="size-4 text-muted-foreground" aria-hidden />}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-ink-strong">
          {name}
          {ext ? <span className="text-muted-foreground">{ext}</span> : null}
        </span>
        {item.status === 'processing' ? (
          <span className="block text-caption text-muted-foreground">{copy.optimising}</span>
        ) : null}
      </span>
    </span>
  )
}
