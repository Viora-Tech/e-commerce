'use client'

import { COLLECTION_SORTS, type CollectionSort } from '@commerce/core/collections'
import { ArrowUpDown, Columns, Filter, LayoutGrid, ListView } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { collectionDetailContent, SORT_LABELS } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'

export type ItemsView = 'grid' | 'list'

type CollectionItemsToolbarProps = {
  view: ItemsView
  onView: (view: ItemsView) => void
  filtering: boolean
  onFilter: () => void
  perRow: number
  onPerRow: (n: number) => void
  sortOrder: CollectionSort
  onSort: (sort: CollectionSort) => void
}

export const PER_ROW_CHOICES = [3, 4, 5, 6] as const

const TOGGLE =
  'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4'

/**
 * Shopify's "Collection items" toolbar: tiles or list, the filter button, tiles per row (tiles
 * only) and, on the right, the sort order the storefront uses.
 */
export default function CollectionItemsToolbar({
  view,
  onView,
  filtering,
  onFilter,
  perRow,
  onPerRow,
  sortOrder,
  onSort,
}: CollectionItemsToolbarProps) {
  // Hooks
  const { items: copy, products } = useCopy(collectionDetailContent)

  // Render logic
  const sortItems = Object.fromEntries(COLLECTION_SORTS.map((s) => [s, SORT_LABELS[s]]))
  const rowItems = Object.fromEntries(PER_ROW_CHOICES.map((n) => [String(n), String(n)]))

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
        <button
          type="button"
          aria-label={copy.gridView}
          title={copy.gridView}
          aria-pressed={view === 'grid'}
          onClick={() => onView('grid')}
          className={cn(TOGGLE, view === 'grid' && 'bg-card text-foreground shadow-xs')}
        >
          <LayoutGrid aria-hidden />
        </button>
        <button
          type="button"
          aria-label={copy.listView}
          title={copy.listView}
          aria-pressed={view === 'list'}
          onClick={() => onView('list')}
          className={cn(TOGGLE, view === 'list' && 'bg-card text-foreground shadow-xs')}
        >
          <ListView aria-hidden />
        </button>
      </div>
      <Button
        variant={filtering ? 'secondary' : 'ghost'}
        size="icon-sm"
        aria-label={copy.filter}
        title={copy.filter}
        aria-pressed={filtering}
        onClick={onFilter}
      >
        <Filter aria-hidden />
      </Button>
      {view === 'grid' ? (
        <Select items={rowItems} value={String(perRow)} onValueChange={(n) => onPerRow(Number(n))}>
          <SelectTrigger size="sm" aria-label={copy.perRow} title={copy.perRow} className="w-auto">
            <Columns aria-hidden className="size-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PER_ROW_CHOICES.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      <div className="ml-auto">
        <Select
          items={sortItems}
          value={sortOrder}
          onValueChange={(next) => onSort(String(next) as CollectionSort)}
        >
          <SelectTrigger size="sm" aria-label={products.sort} className="w-auto">
            <ArrowUpDown aria-hidden className="size-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {COLLECTION_SORTS.map((s) => (
              <SelectItem key={s} value={s}>
                {SORT_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
