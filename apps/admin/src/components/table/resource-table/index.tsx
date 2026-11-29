'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Card } from '@commerce/ui/shadcn/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import { createColumnHelper, type RowData, useTable } from '@tanstack/react-table'
import { useRouter } from 'next/navigation'
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react'
import { type FilterGroup, hasFilter } from '@/components/table/filter-panel'
import RowActionsCell from '@/components/table/row-actions-cell'
import TableSkeletonRows from '@/components/table/table-skeleton-rows'
import { tableContent } from '@/data/table'
import { useCopy } from '@/hooks/use-copy'
import { publishListSelection } from '@/lib/list-selection'
import { keepMiddleClick, openRow } from '../open-row'
import {
  type CellAlign,
  defineColumns,
  type ResourceColumn,
  type ResourceColumnSpec,
  selectionColumn,
} from './columns'
import { type ResourceTableFeatures, resourceTableFeatures } from './features'
import ResourceTablePagination from './pagination'
import { useExpanded, useRowSelection, viewOf } from './row-state'
import SelectionBar from './selection-bar'
import { CELL_BY_DENSITY, FILL, HEAD, ROW_MUTED, ROW_STRUCK, SKELETON_ROWS } from './styles'
import TableFeedback from './table-feedback'
import {
  listScopeKey,
  type TableSort,
  tableMinWidth,
  useClearOnChange,
  useColumnPrefs,
  useTableSorting,
} from './table-state'
import ResourceTableToolbar, { type AppliedFilter } from './toolbar'

export type { AppliedFilter, ResourceColumnSpec, TableSort }

type CellMeta = { align?: CellAlign; className?: string; minWidth?: number }

export type ResourceTableProps<T extends RowData> = {
  resourceName: { singular: string; plural: string }
  columns: ResourceColumnSpec<T>[]
  items: T[]
  getId: (item: T) => string
  /** Row click navigates here (and the row shows a pointer). */
  href?: (item: T) => string
  loading?: boolean
  query: string
  onQueryChange: (q: string) => void
  /**
   * The one way to switch a list's views (Figma Table / View select): pass a `ViewSelect`.
   * There are no pill tabs on tables, so every list looks the same.
   */
  views?: ReactNode
  /**
   * The list's filters (`lib/*-list-filters.ts` groups). The toolbar's Filter menu lists them;
   * each applied one shows as a chip with its own popover. URL params stay the source of truth.
   */
  filterGroups?: FilterGroup[] | undefined | undefined
  applied?: AppliedFilter[]
  onClearAll?: () => void
  page: number
  perPage: number
  total: number
  onPageChange: (page: number) => void
  /** Shows the rows-per-page select (10 / 25 / 50 / 100) in the footer. */
  onPerPageChange?: (perPage: number) => void
  selectable?: boolean
  /**
   * Controlled selection, for a page whose own buttons act on the selected rows (Shipments'
   * "Book selected"). Without it the table keeps the selection itself.
   */
  selection?: { ids: string[]; onChange: (ids: string[]) => void }
  /**
   * The bulk actions. While rows are ticked the header row turns into the bulk bar (Shopify):
   * the selection menu, these actions (main ones as buttons, the rest in a More menu) and "Show
   * all selected". Call `clear` after one runs. `bulkBarCompact`: shorter buttons (Orders).
   */
  bulkActions?: (selectedIds: string[], clear: () => void) => ReactNode
  bulkBarCompact?: boolean
  /**
   * Every id the current search and filters match, for the selection bar's "Select all N"
   * (Shopify-style). Without it, selection stays on the visible page.
   */
  loadAllIds?: (() => Promise<string[]>) | undefined
  empty?: { heading: string; body?: string; action?: ReactNode }
  /** Replaces the generic "No results" when a search or filter finds nothing. */
  noResults?: { heading: string; body?: string; action?: ReactNode } | undefined
  /**
   * The rows could not be read: the body shows the error with Try again in place of the rows
   * (and never "No orders"), under the same header row, so nothing moves.
   */
  error?: { heading?: string; body?: string; onRetry: () => void } | undefined
  /**
   * Per-row actions, drawn in a trailing cell. The cell's own controls must stop
   * propagation: a table with `href` navigates from a click anywhere in the row.
   */
  rowActions?: (item: T) => ReactNode
  /** Rows with nothing left to do, drawn dimmed (Shopify's greyed rows). Still clickable. */
  rowMuted?: (item: T) => boolean
  rowMutedStyle?: keyof typeof ROW_MUTED // `text`: grey text only, chips keep colour (Orders)
  rowStruck?: (item: T) => boolean // struck through (cancelled orders), chips unstruck
  density?: 'default' | 'compact' // `compact`: one-line 2.5rem rows
  /**
   * Row-end icon cells (Saleor datagrid): square icon buttons flush to the row edge, split by
   * vertical dividers. Use `RowIconCells` for the content; the value is how many cells it draws.
   */
  rowIconCells?: { count: 1 | 2 | 3; render: (item: T) => ReactNode }
  /**
   * From `md`, fit the page's height: the toolbar and the header row stay put and only the rows
   * scroll (pager in view). The boxes around it take part through `PAGE_FILL_CHAIN`
   * (`lib/page-fill`); PageBody and AppShell already do (owner, 28 Nov).
   */
  fill?: boolean
  /** Kept for older call sites; every table now uses the one Saleor-style density. */
  size?: 'compact' | 'frame'
  /** The order the server sends, shown ticked in the sort menu (Orders: Date, newest first). */
  defaultSort?: TableSort | undefined
  /**
   * The page's own sort (kept in its URL, #7); `null` is the default sort. Pass both or neither;
   * without them the table keeps the sort itself.
   */
  sort?: TableSort | null | undefined
  onSortChange?: ((sort: TableSort | null) => void) | undefined
  /** Columns that start hidden; the columns menu can show them. */
  defaultHidden?: string[] | undefined
  /** Remembers the viewer's shown columns and their order in this browser under this key (#9). */
  columnsStorageKey?: string | undefined
  /**
   * A tree table (Inventory's Products view): rows with sub rows fold them underneath. A click
   * on such a row toggles it; sorting keeps sub rows under their row; ticking it ticks its sub
   * rows, and only rows without sub rows are ever in the selection.
   */
  tree?:
    | {
        getSubRows: (item: T) => T[] | undefined
        expanded: Record<string, boolean>
        onExpandedChange: (expanded: Record<string, boolean>) => void
      }
    | undefined
}

/* Icon cells are 44px squares (the row height); the column drops its padding so the
   dividers run the full row height. */
const ICON_CELL_WIDTH = {
  1: 'w-11 p-0 last:pr-0 md:last:pr-0',
  2: 'w-22 p-0 last:pr-0 md:last:pr-0',
  3: 'w-33 p-0 last:pr-0 md:last:pr-0',
} as const

/* The row actions column: the ⋯ menu (no open arrow; the row opens the page). */
const ACTIONS_WIDTH = 'w-11 p-0 last:pr-2 md:last:pr-2'

const ALIGN: Record<CellAlign, string> = {
  start: 'text-left',
  center: 'text-center',
  end: 'text-right',
}

/**
 * The one table: a hairline card holding the filter bar, the grid and the pager.
 * Paging and search are server-side; sorting and selection act on the loaded page.
 */
function tableColumns<T extends RowData>(props: ResourceTableProps<T>, copy: typeof tableContent) {
  const selectable = props.selectable ?? true
  return [
    ...(selectable ? [selectionColumn<T>(copy)] : []),
    ...defineColumns(props.columns),
    ...(props.rowActions || props.href
      ? [actionsColumn<T>(props.rowActions, props.href, ACTIONS_WIDTH)]
      : []),
    ...(props.rowIconCells
      ? [
          actionsColumn<T>(
            props.rowIconCells.render,
            undefined,
            ICON_CELL_WIDTH[props.rowIconCells.count],
          ),
        ]
      : []),
  ]
}

/** The trailing actions column: unnamed, unsortable and never hidden by the View menu. */
function actionsColumn<T extends RowData>(
  render: ((item: T) => ReactNode) | undefined,
  href: ((item: T) => string) | undefined,
  className: string,
): ResourceColumn<T> {
  const helper = createColumnHelper<ResourceTableFeatures, T>()
  return helper.display({
    id: '__actions',
    header: () => null,
    cell: ({ row }) =>
      className === ACTIONS_WIDTH ? (
        <RowActionsCell href={href?.(row.original)}>{render?.(row.original)}</RowActionsCell>
      ) : (
        render?.(row.original)
      ),
    enableSorting: false,
    enableHiding: false,
    meta: { align: 'end', className },
  })
}

export default function ResourceTable<T extends RowData>(props: ResourceTableProps<T>) {
  // Hooks
  const tableCopy = useCopy(tableContent)
  const router = useRouter()
  const [sorting, setSorting] = useTableSorting(props.defaultSort, {
    sort: props.sort,
    onSortChange: props.onSortChange,
  })
  const columnPrefs = useColumnPrefs(props.columnsStorageKey, props.defaultHidden)
  const [rowSelection, setRowSelection] = useRowSelection(props.selection)
  const [onlySelected, setOnlySelected] = useState(false)
  const [selectingAll, setSelectingAll] = useState(false)
  // The AI assistant acts on the rows ticked now (#983); leaving the list clears them.
  useEffect(() => {
    const path = window.location.pathname
    publishListSelection(
      path,
      Object.keys(rowSelection).filter((id) => rowSelection[id]),
    )
    return () => publishListSelection(path, [])
  }, [rowSelection])
  // Another tab or view, a filter, a search or a page shows other rows: the selection (and the
  // bulk bar's "1 order selected") would point at rows no longer on screen, so it clears.
  useClearOnChange(
    listScopeKey({
      view: viewOf(props.views),
      filterGroups: props.filterGroups,
      applied: props.applied,
      query: props.query,
      page: props.page,
      perPage: props.perPage,
    }),
    () => {
      if (Object.keys(rowSelection).some((id) => rowSelection[id])) setRowSelection({})
      setOnlySelected(false)
    },
  )
  const [expanded, setExpanded] = useExpanded(props.tree)
  const table = useTable({
    features: resourceTableFeatures,
    data: props.items,
    columns: tableColumns(props, tableCopy),
    getRowId: (row) => props.getId(row),
    getSubRows: props.tree?.getSubRows,
    // In a tree only the leaves are selected; a parent's box ticks them (see `selectionColumn`).
    enableRowSelection:
      props.tree && (props.selectable ?? true)
        ? (row) => row.subRows.length === 0
        : (props.selectable ?? true),
    // The page owns the expanded rows; a refresh after an edit keeps them open.
    autoResetExpanded: false,
    onSortingChange: setSorting,
    onColumnVisibilityChange: columnPrefs.changeVisibility,
    onColumnOrderChange: columnPrefs.changeOrder,
    onRowSelectionChange: setRowSelection,
    onExpandedChange: (next) =>
      setExpanded(next, () =>
        table
          .getCoreRowModel()
          .flatRows.filter((r) => r.subRows.length > 0)
          .map((r) => r.id),
      ),
    state: {
      sorting,
      columnVisibility: columnPrefs.visibility,
      columnOrder: columnPrefs.order,
      rowSelection,
      expanded,
    },
  })

  // Helpers
  const clearSelection = () => {
    setRowSelection({})
    setOnlySelected(false)
  }
  const selectAllMatching = async () => {
    if (!props.loadAllIds) return
    setSelectingAll(true)
    try {
      const ids = await props.loadAllIds()
      setRowSelection(Object.fromEntries(ids.map((id) => [id, true])))
    } finally {
      setSelectingAll(false)
    }
  }
  const handleClearNarrowing = () => {
    props.onClearAll?.()
    if (props.query) props.onQueryChange('')
  }
  const resetColumns = () => columnPrefs.reset()

  // Render logic
  const columnTitles = Object.fromEntries(props.columns.map((c) => [c.id, c.title]))
  const sortTitles = Object.fromEntries(props.columns.map((c) => [c.id, c.sortTitle ?? c.title]))
  const sortOrder = props.columns
    .map((c, i) => ({ id: c.id, rank: c.sortRank ?? props.columns.length + i }))
    .sort((a, b) => a.rank - b.rank)
    .map((c) => c.id)
  const sortLabels = Object.fromEntries(
    props.columns.flatMap((c) => (c.sortLabels ? [[c.id, c.sortLabels]] : [])),
  )
  const selectedIds = Object.keys(rowSelection).filter((id) => rowSelection[id])
  /* While rows are ticked the header row turns into the bulk bar. */
  const selecting = selectedIds.length > 0 && Boolean(props.bulkActions)
  /* "Show all selected": only the ticked rows (a tree row stays while any sub row is ticked). */
  const showSelected = onlySelected && selecting
  // Nothing ticked any more (the last row unticked): the next selection starts on every row.
  if (onlySelected && !selecting) setOnlySelected(false)
  const rows = showSelected
    ? table.getRowModel().rows.filter((r) => r.getIsSelected() || r.getIsSomeSelected())
    : table.getRowModel().rows
  const visibleColumns = table.getVisibleLeafColumns()
  const visibleCount = visibleColumns.length
  /* The grid never squeezes a column below its minimum (~8rem): it scrolls sideways instead of
     letting dates, totals and pills run into each other (#895, #10). */
  const minWidth = {
    '--table-min-width': `${tableMinWidth(visibleColumns.map((c) => (c.columnDef.meta ?? {}) as CellMeta))}rem`,
  } as CSSProperties
  const showError = !props.loading && Boolean(props.error)
  const isEmpty = !props.loading && props.items.length === 0
  /** A search or a filter is narrowing the list (so empty means "no results", not "none yet"). */
  const narrowed = props.query.length > 0 || (props.filterGroups ?? []).some(hasFilter)
  const feedback = showError ? 'error' : isEmpty ? (narrowed ? 'noResults' : 'empty') : null
  /* A refetch keeps the height of the rows on screen, so the pager does not jump under the
     pointer; a first load draws a few rows. */
  const skeletonRows = Math.max(1, Math.min(props.items.length || SKELETON_ROWS, props.perPage))

  return (
    <Card
      gap="none"
      inset="y-none"
      className={cn('overflow-hidden', props.fill && FILL.card)}
      data-page-fill={props.fill ? '' : undefined}
    >
      <ResourceTableToolbar
        table={table}
        plural={props.resourceName.plural}
        query={props.query}
        onQueryChange={props.onQueryChange}
        views={props.views}
        filterGroups={props.filterGroups}
        columnTitles={columnTitles}
        sortTitles={sortTitles}
        sortOrder={sortOrder}
        sortLabels={sortLabels}
        columnOrder={columnPrefs.order}
        onResetColumns={resetColumns}
      />
      <div className={cn('relative', props.fill && FILL.frame)}>
        {/* While rows are ticked the bulk bar takes the header row, outside the sideways scroller
            so its actions stay in view; the inert header cells underneath keep the widths. */}
        {selecting ? (
          <div className="absolute inset-x-0 top-0 z-10">
            <SelectionBar
              count={selectedIds.length}
              total={props.total}
              pageFull={table.getIsAllPageRowsSelected()}
              onTogglePage={(checked) =>
                checked ? table.toggleAllPageRowsSelected(true) : clearSelection()
              }
              plural={props.resourceName.plural}
              singular={props.resourceName.singular}
              onSelectAll={props.loadAllIds ? selectAllMatching : undefined}
              selectingAll={selectingAll}
              showSelected={showSelected}
              onShowSelectedChange={setOnlySelected}
              actions={props.bulkActions?.(selectedIds, clearSelection)}
              onClear={clearSelection}
              compact={props.bulkBarCompact}
            />
          </div>
        ) : null}
        <div className={cn('no-scrollbar overflow-x-auto', props.fill && FILL.scroller)}>
          <Table
            className="w-full min-w-(--table-min-width) table-fixed border-separate border-spacing-0"
            style={minWidth}
          >
            <TableHeader className="[&_tr]:border-0" inert={selecting}>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="hover:bg-transparent">
                  {hg.headers.map((header) => {
                    const meta = header.column.columnDef.meta as CellMeta | undefined
                    return (
                      <TableHead
                        key={header.id}
                        className={cn(
                          HEAD,
                          props.fill && FILL.head,
                          ALIGN[meta?.align ?? 'start'],
                          meta?.className,
                        )}
                      >
                        {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                      </TableHead>
                    )
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {props.loading ? (
                <TableSkeletonRows
                  columns={visibleCount}
                  rows={skeletonRows}
                  cellClassName={CELL_BY_DENSITY[props.density ?? 'default']}
                  label={tableCopy.loading(props.resourceName.plural)}
                />
              ) : showError ? null : (
                rows.map((row) => {
                  const target = props.href?.(row.original)
                  const folds = Boolean(props.tree) && row.getCanExpand()
                  return (
                    <TableRow
                      key={row.id}
                      data-state={row.getIsSelected() ? 'selected' : undefined}
                      className={cn(
                        'group/row border-0 tabular-nums transition-colors duration-150 hover:bg-row-hover data-[state=selected]:bg-primary-soft motion-reduce:transition-none',
                        (target || folds) && 'cursor-pointer',
                        props.rowMuted?.(row.original) && ROW_MUTED[props.rowMutedStyle ?? 'fade'],
                        props.rowStruck?.(row.original) && ROW_STRUCK,
                      )}
                      onClick={
                        target
                          ? (e) => openRow(e, target, (to) => router.push(to))
                          : folds
                            ? () => row.toggleExpanded()
                            : undefined
                      }
                      onAuxClick={
                        target ? (e) => openRow(e, target, (to) => router.push(to)) : undefined
                      }
                      onMouseDown={target ? keepMiddleClick : undefined}
                    >
                      {row.getVisibleCells().map((cell) => {
                        const meta = cell.column.columnDef.meta as CellMeta | undefined
                        return (
                          <TableCell
                            key={cell.id}
                            className={cn(
                              CELL_BY_DENSITY[props.density ?? 'default'],
                              'text-foreground',
                              ALIGN[meta?.align ?? 'start'],
                              meta?.className,
                            )}
                          >
                            <table.FlexRender cell={cell} />
                          </TableCell>
                        )
                      })}
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
          {feedback ? (
            <TableFeedback
              kind={feedback}
              plural={props.resourceName.plural}
              words={
                feedback === 'error'
                  ? props.error
                  : feedback === 'noResults'
                    ? props.noResults
                    : props.empty
              }
              onRetry={props.error?.onRetry}
              onClear={handleClearNarrowing}
            />
          ) : null}
        </div>
      </div>
      {props.total > 0 && !showError ? (
        <ResourceTablePagination
          page={props.page}
          perPage={props.perPage}
          total={props.total}
          onPageChange={props.onPageChange}
          onPerPageChange={props.onPerPageChange}
        />
      ) : null}
    </Card>
  )
}
