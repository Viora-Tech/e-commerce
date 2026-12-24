import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsUpDown,
  Columns,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Search,
  SlidersHorizontal,
  X,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { siteConfig } from '@commerce/config/site'
import { useNavigate } from '@tanstack/solid-router'
import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js'
import { orderRowDone } from '@/components/orders/order-stage'
import { type OrderListFilter, ordersContent } from '@/data/orders'
import { tableContent } from '@/data/table'
import { useCopy, useFormat } from '~/lib/copy'
import type { OrdersSearch } from '~/router'
import { buttonVariants } from '~/ui/button'
import { Checkbox } from '~/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '~/ui/popover'
import { Skeleton } from '~/ui/skeleton'
import { type Column, ORDER_HIDDEN_COLUMNS, type OrderRow, orderColumns } from './columns'
import { tableMinWidth } from './table-width'
import { allFilters, type FilterKey, filterGroups, picked } from './filters'

/* Measurements from apps/admin components/table/resource-table/styles.ts. */
const TOOLBAR_ROW = 'flex flex-wrap items-center gap-2 py-2 pr-2 pl-1.5'
const CONTROL =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-sm text-body font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[expanded]:bg-muted data-[expanded]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0'
const HEAD = 'h-10 bg-transparent px-3 py-0 text-period font-normal text-muted-foreground first:pl-3 last:pr-3'
const HEAD_FILL = 'md:sticky md:top-0 md:z-1 md:bg-card md:shadow-[inset_0_-0.0625rem_0_var(--border)]'
const CELL = 'h-15 border-t border-border px-3 py-1.5 text-body first:pl-3 last:pr-3'
const ROW_MUTED = '[&>td]:opacity-40 [&>td]:grayscale [&>td]:transition-opacity hover:[&>td]:opacity-80'
const ALIGN = { start: 'text-left', center: 'text-center', end: 'text-right' } as const
const STEP =
  'flex h-9 items-center gap-1 rounded-sm px-2.5 text-body font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4'
const PAGE =
  'flex size-9 items-center justify-center rounded-sm text-body font-medium text-foreground tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const COLUMNS_KEY = 'solid:orders:columns'

type View = { value: OrderListFilter | null; label: string; count?: number | undefined }
type Sort = { id: string; desc: boolean }

function pageSlots(page: number, totalPages: number): (number | 'gap-start' | 'gap-end')[] {
  const keep = new Set([1, totalPages, page - 1, page, page + 1])
  const pages = [...keep].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b)
  const slots: (number | 'gap-start' | 'gap-end')[] = []
  pages.forEach((p, i) => {
    const prev = pages[i - 1]
    if (prev !== undefined && p - prev > 1) slots.push(i === 1 ? 'gap-start' : 'gap-end')
    slots.push(p)
  })
  return slots
}

function loadHidden(): string[] {
  try {
    const raw = localStorage.getItem(COLUMNS_KEY)
    return raw ? (JSON.parse(raw) as string[]) : ORDER_HIDDEN_COLUMNS
  } catch {
    return ORDER_HIDDEN_COLUMNS
  }
}

/**
 * The Orders table card (apps/admin ResourceTable for Orders): views, search with filter pills,
 * Filter / Sort / Columns, the rows with a tick column, and the pager. Paging, search and
 * filters are the server's; sorting and selection act on the loaded page, as in the Next admin.
 */
export default function OrdersTable(props: {
  rows: OrderRow[]
  total: number
  loading: boolean
  refetching: boolean
  failed: boolean
  onRetry: () => void
  search: OrdersSearch
  perPage: number
  onSearch: (patch: Partial<OrdersSearch>, replace?: boolean) => void
  views: View[]
  custom?: { label: string; count?: number | undefined } | undefined
}) {
  const copy = useCopy(ordersContent)
  const table = useCopy(tableContent)
  const fmt = useFormat()
  const navigate = useNavigate()
  const columns = orderColumns(copy, fmt)
  const groups = filterGroups(copy.filters)

  const [hidden, setHidden] = createSignal<string[]>(loadHidden())
  const [selected, setSelected] = createSignal<Set<string>>(new Set())
  const [query, setQuery] = createSignal(props.search.query ?? '')
  const sort = (): Sort => {
    const m = /^([a-z]+)\.(asc|desc)$/.exec(props.search.sort ?? '')
    return m?.[1] ? { id: m[1], desc: m[2] === 'desc' } : { id: 'date', desc: true }
  }

  // Typing searches after a short pause, replacing the history entry (as the Next admin).
  let timer: ReturnType<typeof setTimeout> | undefined
  const onQuery = (value: string) => {
    setQuery(value)
    clearTimeout(timer)
    timer = setTimeout(() => props.onSearch({ query: value || undefined, page: undefined }, true), 250)
  }
  // Another page of rows: the ticks belong to the old one.
  createEffect(on(() => props.rows, () => setSelected(new Set<string>())))

  const visible = createMemo(() => columns.filter((c) => !hidden().includes(c.id)))
  const sorted = createMemo(() => {
    const s = sort()
    const col = columns.find((c) => c.id === s.id)
    if (!col?.sortValue) return props.rows
    const value = col.sortValue
    return [...props.rows].sort((a, b) => {
      const x = value(a)
      const y = value(b)
      const c = x < y ? -1 : x > y ? 1 : 0
      return s.desc ? -c : c
    })
  })
  const minWidth = () => tableMinWidth([{ class: 'w-10' }, ...visible()])
  const page = () => props.search.page ?? 1
  const totalPages = () => Math.max(1, Math.ceil(props.total / props.perPage))
  const from = () => (props.total === 0 ? 0 : (page() - 1) * props.perPage + 1)
  const to = () => Math.min(props.total, page() * props.perPage)
  const current = () => props.views.find((v) => v.value === (props.search.status ?? null)) ?? props.views[0]
  const allTicked = () => props.rows.length > 0 && props.rows.every((r) => selected().has(r.id))
  const someTicked = () => props.rows.some((r) => selected().has(r.id))

  const toggleRow = (id: string, on: boolean) => {
    const next = new Set(selected())
    if (on) next.add(id)
    else next.delete(id)
    setSelected(next)
  }
  const toggleColumn = (id: string) => {
    const next = hidden().includes(id) ? hidden().filter((h) => h !== id) : [...hidden(), id]
    setHidden(next)
    localStorage.setItem(COLUMNS_KEY, JSON.stringify(next))
  }
  const setFilter = (key: FilterKey, value: string, single: boolean) => {
    const now = picked(allFilters[key] as readonly string[], props.search[key])
    const next = single
      ? now.includes(value) ? [] : [value]
      : now.includes(value) ? now.filter((v) => v !== value) : [...now, value]
    props.onSearch({ [key]: next.length ? next.join(',') : undefined, page: undefined })
  }
  const chips = () =>
    groups.flatMap((g) => {
      const values = picked(g.options.map((o) => o.value) as string[], props.search[g.key])
      if (!values.length) return []
      const labels = values.map((v) => g.options.find((o) => o.value === v)?.label ?? v)
      return [{ key: g.key, field: g.label, label: labels.join(', ') }]
    })
  const openRow = (e: MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest('a,button,[role=checkbox],label')) return
    if (e.metaKey || e.ctrlKey || e.button === 1) return void window.open(`/orders/${id}`, '_blank')
    navigate({ to: '/orders/$id', params: { id } })
  }

  return (
    <div
      data-slot="card"
      data-page-fill=""
      class="group/card flex flex-col gap-0 overflow-hidden rounded-lg surface-card py-0 text-body text-card-foreground md:min-h-64"
    >
      {/* Toolbar: views, a divider, the search-and-filter bar, then Filter, Sort and Columns. */}
      <div class="flex flex-col border-b border-border">
        <div class={TOOLBAR_ROW}>
          <DropdownMenu placement="bottom-start">
            <DropdownMenuTrigger
              aria-label={copy.viewLabel}
              class="flex h-9 shrink-0 items-center gap-1.5 rounded-sm pr-2 pl-2.5 text-body font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[expanded]:bg-muted"
            >
              {props.custom?.label ?? current()?.label}
              <Show
                when={(props.custom ? props.custom.count : current()?.count) !== undefined}
                fallback={<Skeleton class="h-3 w-8" />}
              >
                <span class="text-period font-normal text-muted-foreground tabular-nums">
                  {fmt.number((props.custom ? props.custom.count : current()?.count) ?? 0)}
                </span>
              </Show>
              <ChevronsUpDown class="size-3.5 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent class="min-w-60">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{table.views}</DropdownMenuLabel>
                <For each={props.views}>
                  {(v) => {
                    const on = () => !props.custom && v.value === (props.search.status ?? null)
                    return (
                      <DropdownMenuItem onSelect={() => props.onSearch({ status: v.value ?? undefined, page: undefined })}>
                        <span class="flex size-4 shrink-0 items-center justify-center">
                          <Show when={on()}>
                            <CheckIcon class="size-4" />
                          </Show>
                        </span>
                        <span class={on() ? 'flex-1 font-medium' : 'flex-1'}>{v.label}</span>
                        <Show when={v.count !== undefined}>
                          <span class="ml-4 text-period text-muted-foreground tabular-nums">{fmt.number(v.count ?? 0)}</span>
                        </Show>
                      </DropdownMenuItem>
                    )
                  }}
                </For>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <span aria-hidden="true" class="h-5 w-px shrink-0 bg-border" />
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <div class="flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-sm px-2 py-0.5 transition-colors focus-within:bg-muted/50">
              <Search class="size-4 shrink-0 text-muted-foreground" />
              <For each={chips()}>
                {(chip) => (
                  <span class="inline-flex h-7 max-w-full items-center gap-1 rounded-sm border border-border bg-card pr-1 pl-2 text-caption">
                    <span class="truncate">
                      <span class="text-muted-foreground">{chip.field}: </span>
                      {chip.label}
                    </span>
                    <button
                      type="button"
                      aria-label={`${table.clearFilters} ${chip.field}`}
                      class="flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
                      onClick={() => props.onSearch({ [chip.key]: undefined, page: undefined })}
                    >
                      <X />
                    </button>
                  </span>
                )}
              </For>
              <Show when={chips().length >= 2}>
                <button
                  type="button"
                  class="inline-flex h-7 shrink-0 items-center rounded-sm px-1.5 text-body font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={() => props.onSearch({ payment: undefined, fulfilment: undefined, method: undefined, date: undefined, page: undefined })}
                >
                  {table.clearFilters}
                </button>
              </Show>
              <input
                value={query()}
                onInput={(e) => onQuery(e.currentTarget.value)}
                placeholder={chips().length > 0 ? table.searchMore : table.search(copy.resource.plural)}
                aria-label={table.search(copy.resource.plural)}
                class="h-7 min-w-32 flex-1 bg-transparent text-caption font-normal text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Popover placement="bottom-end">
              <PopoverTrigger class={cn(CONTROL, 'min-w-9 px-2')} aria-label={table.filter}>
                <SlidersHorizontal />
                <span class="hidden sm:inline">{table.filter}</span>
              </PopoverTrigger>
              <PopoverContent class="w-64 gap-3 p-3">
                <For each={groups}>
                  {(g) => (
                    <fieldset class="flex flex-col gap-1.5">
                      <legend class="mb-1 text-period font-medium text-muted-foreground">{g.label}</legend>
                      <For each={g.options}>
                        {(o) => {
                          const on = () => picked(allFilters[g.key] as readonly string[], props.search[g.key]).includes(o.value)
                          return (
                            <label class="flex cursor-pointer items-center gap-2 text-body">
                              <Checkbox checked={on()} onChange={() => setFilter(g.key, o.value, g.single)} aria-label={o.label} />
                              {o.label}
                            </label>
                          )
                        }}
                      </For>
                    </fieldset>
                  )}
                </For>
              </PopoverContent>
            </Popover>
            <div class="ml-auto flex items-center gap-1">
              <DropdownMenu placement="bottom-end">
                <DropdownMenuTrigger class={cn(CONTROL, 'size-9', 'bg-muted text-foreground')} aria-label={table.sort} title={table.sort}>
                  <ArrowUpDown />
                </DropdownMenuTrigger>
                <DropdownMenuContent class="min-w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{table.sortBy}</DropdownMenuLabel>
                    <For each={columns.filter((c) => c.sortValue)}>
                      {(c: Column) => {
                        const on = () => sort().id === c.id
                        return (
                          <DropdownMenuItem
                            onSelect={() => {
                              const desc = on() ? !sort().desc : true
                              const isDefault = c.id === 'date' && desc
                              props.onSearch({ sort: isDefault ? undefined : `${c.id}.${desc ? 'desc' : 'asc'}` }, true)
                            }}
                          >
                            <span class="flex size-4 shrink-0 items-center justify-center">
                              <Show when={on()}>
                                <CheckIcon class="size-4" />
                              </Show>
                            </span>
                            <span class="flex-1">{c.sortTitle ?? c.title}</span>
                            <Show when={on()}>
                              <span class="text-period text-muted-foreground">
                                {c.sortLabels ? (sort().desc ? c.sortLabels.desc : c.sortLabels.asc) : sort().desc ? table.sortDesc : table.sortAsc}
                              </span>
                            </Show>
                          </DropdownMenuItem>
                        )
                      }}
                    </For>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu placement="bottom-end">
                <DropdownMenuTrigger class={cn(CONTROL, 'size-9')} aria-label={table.columnsTitle} title={table.columnsTitle}>
                  <Columns />
                </DropdownMenuTrigger>
                <DropdownMenuContent class="min-w-52">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{table.columnsTitle}</DropdownMenuLabel>
                    <For each={columns.filter((c) => c.hideable !== false)}>
                      {(c) => (
                        <DropdownMenuItem closeOnSelect={false} onSelect={() => toggleColumn(c.id)}>
                          <span class="flex size-4 shrink-0 items-center justify-center">
                            <Show when={!hidden().includes(c.id)}>
                              <CheckIcon class="size-4" />
                            </Show>
                          </span>
                          {c.title}
                        </DropdownMenuItem>
                      )}
                    </For>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setHidden(ORDER_HIDDEN_COLUMNS)
                      localStorage.removeItem(COLUMNS_KEY)
                    }}
                  >
                    {table.reset}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
      </div>

      {/* Rows: the grid scrolls both ways in one scroller, the header row sticks on top. */}
      <div class="relative md:flex md:min-h-0 md:flex-col">
        <div class="no-scrollbar overflow-x-auto md:min-h-0 md:overflow-auto md:overscroll-contain md:[&_tbody>tr:first-child>td]:border-t-0">
          <table
            class={cn('w-full min-w-(--table-min-width) table-fixed border-separate border-spacing-0 caption-bottom text-body', props.refetching && 'opacity-70 transition-opacity')}
            style={{ '--table-min-width': `${minWidth()}rem` }}
          >
            <thead>
              <tr>
                <th class={cn(HEAD, HEAD_FILL, 'w-10 text-left')}>
                  <span class="flex items-center">
                    <Checkbox
                      checked={allTicked()}
                      indeterminate={someTicked() && !allTicked()}
                      onChange={(v) => setSelected(v ? new Set(props.rows.map((r) => r.id)) : new Set<string>())}
                      aria-label={table.selectAll}
                    />
                  </span>
                </th>
                <For each={visible()}>
                  {(c) => (
                    <th class={cn(HEAD, HEAD_FILL, ALIGN[c.align ?? 'start'], c.class)}>
                      <span class={cn('inline-flex items-center gap-1', c.align === 'end' && 'justify-end', c.align === 'center' && 'justify-center')}>
                        {c.title}
                        <Show when={sort().id === c.id}>
                          <span class="text-foreground" aria-hidden="true">
                            {sort().desc ? '↓' : '↑'}
                          </span>
                        </Show>
                      </span>
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <Show
                when={!props.loading}
                fallback={
                  <For each={Array.from({ length: 6 })}>
                    {() => (
                      <tr>
                        <td class={CELL}>
                          <Skeleton class="size-4" />
                        </td>
                        <For each={visible()}>
                          {() => (
                            <td class={CELL}>
                              <Skeleton class="h-4 w-3/4" />
                            </td>
                          )}
                        </For>
                      </tr>
                    )}
                  </For>
                }
              >
                <For each={sorted()}>
                  {(o) => (
                    <tr
                      data-state={selected().has(o.id) ? 'selected' : undefined}
                      class={cn(
                        'group/row cursor-pointer border-0 tabular-nums transition-colors duration-150 hover:bg-row-hover data-[state=selected]:bg-primary-soft motion-reduce:transition-none',
                        orderRowDone(o) && ROW_MUTED,
                      )}
                      onClick={(e) => openRow(e, o.id)}
                    >
                      <td class={CELL}>
                        <span class="flex items-center">
                          <Checkbox checked={selected().has(o.id)} onChange={(v) => toggleRow(o.id, v)} aria-label={table.selectRow} />
                        </span>
                      </td>
                      <For each={visible()}>
                        {(c) => <td class={cn(CELL, 'text-foreground', ALIGN[c.align ?? 'start'], c.class)}>{c.render(o)}</td>}
                      </For>
                    </tr>
                  )}
                </For>
              </Show>
            </tbody>
          </table>
          <Show when={!props.loading && (props.failed || props.rows.length === 0)}>
            <div class="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <p class="text-body-strong text-foreground">
                {props.failed
                  ? copy.loadFailed
                  : props.search.query || props.search.payment || props.search.fulfilment || props.search.method || props.search.date
                    ? copy.noResults.heading
                    : props.search.status
                      ? copy.emptyView.heading
                      : copy.empty.heading}
              </p>
              <Show when={props.failed}>
                <button type="button" class={buttonVariants({ variant: 'outline', size: 'sm' })} onClick={() => props.onRetry()}>
                  {copy.filters.picker.retry}
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </div>

      {/* Pager: "Showing 1–50 of 64", rows per page, Previous, pages, Next. */}
      <nav
        aria-label="Pagination"
        class="flex min-h-14 flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-caption font-normal text-muted-foreground"
      >
        <span class="tabular-nums">{table.showing(from(), to(), props.total)}</span>
        <div class="flex items-center gap-4">
          <div class="hidden items-center gap-2 sm:flex">
            <span>{table.rowsPerPage}</span>
            <DropdownMenu placement="top-end">
              <DropdownMenuTrigger class={cn(buttonVariants({ variant: 'outline' }), 'gap-1.5 px-3 tabular-nums')} aria-label={table.rowsPerPage}>
                {props.perPage}
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent class="min-w-20">
                <For each={siteConfig.ui.rowsPerPage.options}>
                  {(n) => (
                    <DropdownMenuItem class="tabular-nums" onSelect={() => props.onSearch({ perPage: n, page: undefined })}>
                      {n}
                    </DropdownMenuItem>
                  )}
                </For>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div class="flex items-center gap-1">
            <button type="button" class={STEP} disabled={page() <= 1} onClick={() => props.onSearch({ page: page() - 1 })} aria-label={table.previous}>
              <ChevronLeftIcon />
              <span class="hidden sm:inline">{table.previousLabel}</span>
            </button>
            <For each={pageSlots(page(), totalPages())}>
              {(slot) =>
                typeof slot === 'number' ? (
                  <button
                    type="button"
                    aria-current={slot === page() ? 'page' : undefined}
                    onClick={() => props.onSearch({ page: slot > 1 ? slot : undefined })}
                    class={cn(PAGE, slot === page() && 'key-neutral hover:bg-transparent')}
                  >
                    {slot}
                  </button>
                ) : (
                  <span aria-hidden="true" class="hidden size-9 items-center justify-center text-muted-foreground sm:flex">
                    …
                  </span>
                )
              }
            </For>
            <button type="button" class={STEP} disabled={page() >= totalPages()} onClick={() => props.onSearch({ page: page() + 1 })} aria-label={table.next}>
              <span class="hidden sm:inline">{table.nextLabel}</span>
              <ChevronRightIcon />
            </button>
          </div>
        </div>
      </nav>
    </div>
  )
}
