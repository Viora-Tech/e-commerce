'use client'

import type { CollectionKind, CollectionSort } from '@commerce/core/collections'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { SortableList } from '@commerce/ui/sortable'
import { type ReactNode, useState } from 'react'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import SelectProductsDialog, {
  type PickedProducts,
} from '@/components/products/select-products-dialog'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'
import CollectionItemsFilters, { type ItemsStatus } from './collection-items-filters'
import CollectionItemsFooter from './collection-items-footer'
import CollectionItemsToolbar, { type ItemsView } from './collection-items-toolbar'
import CollectionMoveDialog from './collection-move-dialog'
import CollectionProductRow from './collection-product-row'
import CollectionProductTile from './collection-product-tile'
import { moveToPosition, type PickedProduct } from './form-state'

type CollectionProductsCardProps = {
  kind: CollectionKind
  products: PickedProduct[]
  sortOrder: CollectionSort
  onSortChange: (sort: CollectionSort) => void
  /** Manual collections only: add, remove and reorder. */
  onProducts: (products: PickedProduct[]) => void
}

/** Shopify shows 60 a page. */
const DEFAULT_PER_PAGE = 60

const GRID_COLS: Record<number, string> = {
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
  5: 'sm:grid-cols-5',
  6: 'sm:grid-cols-6',
}

function displayOrder(products: PickedProduct[], sort: CollectionSort): PickedProduct[] {
  const price = (p: PickedProduct) => p.pricePaiseMin ?? 0
  if (sort === 'title_asc') return [...products].sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'title_desc') return [...products].sort((a, b) => b.title.localeCompare(a.title))
  if (sort === 'price_asc') return [...products].sort((a, b) => price(a) - price(b))
  if (sort === 'price_desc') return [...products].sort((a, b) => price(b) - price(a))
  return products
}

function fromPick(picked: PickedProducts): PickedProduct[] {
  return picked.map(({ product: p }) => ({
    id: p.id,
    title: p.title,
    imageUrl: p.imageUrl,
    status: p.status,
    available: p.available,
    pricePaiseMin: p.pricePaiseMin,
    pricePaiseMax: p.pricePaiseMax,
  }))
}

/**
 * Shopify's "Collection items" card: tiles or a list, a filter row, tiles per row, the sort
 * order and a page size. Manual collections add through the Select products dialog, remove one
 * or several, and reorder by dragging (list) or by position number; automatic ones list what the
 * conditions matched, read only.
 */
export default function CollectionProductsCard({
  kind,
  products,
  sortOrder,
  onSortChange,
  onProducts,
}: CollectionProductsCardProps) {
  // Hooks
  const { products: copy, items } = useCopy(collectionDetailContent)
  const [view, setView] = useState<ItemsView>('grid')
  const [filtering, setFiltering] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<ItemsStatus>('all')
  const [perRow, setPerRow] = useState(4)
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE)
  const [adding, setAdding] = useState(false)
  const [moving, setMoving] = useState<PickedProduct | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  // Helpers
  const positionOf = (id: string) => products.findIndex((p) => p.id === id) + 1

  /** A list row; `movable` is true in a manual order, where the position number moves it. */
  const renderRow = (p: PickedProduct, movable: boolean, handle?: ReactNode) => {
    const manual = kind === 'manual'
    return (
      <CollectionProductRow
        product={p}
        position={positionOf(p.id)}
        handle={handle}
        selected={selected.includes(p.id)}
        onSelect={manual ? (on) => handleSelect(p.id, on) : undefined}
        onMove={movable ? () => setMoving(p) : undefined}
        onRemove={manual ? () => handleRemove([p.id]) : undefined}
      />
    )
  }

  // Event handlers
  const handleAdd = (picked: PickedProducts) => {
    const have = new Set(products.map((p) => p.id))
    onProducts([...products, ...fromPick(picked).filter((p) => !have.has(p.id))])
  }

  const handleRemove = (ids: string[]) => {
    const drop = new Set(ids)
    onProducts(products.filter((p) => !drop.has(p.id)))
    setSelected((s) => s.filter((id) => !drop.has(id)))
  }

  const handleSelect = (id: string, on: boolean) =>
    setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)))

  const handleMove = (position: number) => {
    if (moving) onProducts(moveToPosition(products, moving.id, position))
    setMoving(null)
  }

  const handleQuery = (next: string) => {
    setQuery(next)
    setPage(1)
  }

  const handleStatus = (next: ItemsStatus) => {
    setStatus(next)
    setPage(1)
  }

  // Render logic
  const manual = kind === 'manual'
  const needle = query.trim().toLowerCase()
  const shown = displayOrder(products, sortOrder).filter(
    (p) =>
      (needle === '' || p.title.toLowerCase().includes(needle)) &&
      (status === 'all' || p.status === status),
  )
  const pages = Math.max(1, Math.ceil(shown.length / perPage))
  const current = Math.min(page, pages)
  const start = (current - 1) * perPage
  const rows = shown.slice(start, start + perPage)
  const filtered = needle !== '' || status !== 'all'
  const draggable = manual && sortOrder === 'manual' && !filtered
  const pageIds = rows.map((p) => p.id)
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.includes(id))
  const emptyHeading = filtered ? copy.emptySearch : manual ? copy.emptyManual : copy.emptyAutomatic
  const emptyBody = filtered ? null : manual ? copy.emptyManualBody : copy.emptyAutomaticBody

  return (
    <DataCard
      title={items.heading}
      count={products.length}
      flush
      action={
        manual ? (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {copy.add}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-2.5 px-5 pb-3">
        <CollectionItemsToolbar
          view={view}
          onView={setView}
          filtering={filtering}
          onFilter={() => setFiltering((v) => !v)}
          perRow={perRow}
          onPerRow={setPerRow}
          sortOrder={sortOrder}
          onSort={onSortChange}
        />
        <CollectionItemsFilters
          open={filtering}
          query={query}
          onQuery={handleQuery}
          status={status}
          onStatus={handleStatus}
        />
        {manual && view === 'list' && selected.length > 0 ? (
          <div className="flex items-center gap-3 rounded-lg bg-muted/60 px-3 py-1.5">
            <Checkbox
              checked={allOnPage}
              onCheckedChange={(on) =>
                setSelected(on ? [...new Set([...selected, ...pageIds])] : [])
              }
              aria-label={items.selectAll}
            />
            <span className="text-caption text-foreground">{items.selected(selected.length)}</span>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => handleRemove(selected)}
            >
              {items.removeSelected}
            </Button>
          </div>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 border-line border-t px-4 py-10 text-center">
          <p className="text-body font-medium text-foreground">{emptyHeading}</p>
          {emptyBody ? <EmptyState variant="inline" body={emptyBody} /> : null}
        </div>
      ) : view === 'grid' ? (
        <div className={`grid grid-cols-2 gap-4 px-5 pt-1 pb-4 ${GRID_COLS[perRow] ?? ''}`}>
          {rows.map((p) => (
            <CollectionProductTile
              key={p.id}
              product={p}
              position={positionOf(p.id)}
              onMove={draggable ? () => setMoving(p) : undefined}
              onRemove={manual ? () => handleRemove([p.id]) : undefined}
            />
          ))}
        </div>
      ) : draggable ? (
        <SortableList
          items={rows}
          onReorder={(next) =>
            onProducts([
              ...products.slice(0, start),
              ...next,
              ...products.slice(start + rows.length),
            ])
          }
          getTitle={(p) => p.title}
          labels={copy.sortLabels}
          className="divide-y divide-line border-line border-t"
          renderItem={(p, { handle }) => renderRow(p, true, handle)}
        />
      ) : (
        <ul className="divide-y divide-line border-line border-t">
          {rows.map((p) => (
            <li key={p.id}>{renderRow(p, false)}</li>
          ))}
        </ul>
      )}
      <CollectionItemsFooter
        page={current}
        pages={pages}
        onPage={setPage}
        perPage={perPage}
        onPerPage={(n) => {
          setPerPage(n)
          setPage(1)
        }}
      />
      {moving ? (
        <CollectionMoveDialog
          title={moving.title}
          current={positionOf(moving.id)}
          total={products.length}
          onClose={() => setMoving(null)}
          onMove={handleMove}
        />
      ) : null}
      {manual ? (
        <SelectProductsDialog
          open={adding}
          onOpenChange={setAdding}
          addedProductIds={products.map((p) => p.id)}
          onConfirm={handleAdd}
        />
      ) : null}
    </DataCard>
  )
}
