'use client'

import { ArrowUpDown, Filter, Search } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

export type MarketStatus = 'active' | 'draft'
export type MarketSort = 'name-asc' | 'name-desc' | 'status-asc' | 'status-desc'

type MarketsToolbarProps = {
  query: string
  onQueryChange: (query: string) => void
  statuses: MarketStatus[]
  onStatusesChange: (statuses: MarketStatus[]) => void
  sort: MarketSort
  onSortChange: (sort: MarketSort) => void
}

const SORTS: MarketSort[] = ['name-asc', 'name-desc', 'status-asc', 'status-desc']
const ICON_BUTTON = 'size-8 rounded-lg'

/**
 * The bar above Shopify's markets table: one search box across the width ("Search in all
 * markets"), then a filter and a sort icon button. Filter picks Active / Draft; sort is by market
 * name or status, A–Z or Z–A.
 */
export default function MarketsToolbar({
  query,
  onQueryChange,
  statuses,
  onStatusesChange,
  sort,
  onSortChange,
}: MarketsToolbarProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Helpers
  const sortLabel = (s: MarketSort) =>
    `${s.startsWith('name') ? copy.list.sortName : copy.list.sortStatus} · ${s.endsWith('asc') ? copy.list.az : copy.list.za}`

  // Event handlers
  const handleStatus = (status: MarketStatus, checked: boolean) =>
    onStatusesChange(checked ? [...statuses, status] : statuses.filter((s) => s !== status))
  const handleSort = (next: unknown) => {
    if (SORTS.includes(next as MarketSort)) onSortChange(next as MarketSort)
  }

  // Render logic
  const l = copy.list

  return (
    <div className="flex items-center gap-2 border-b px-3 py-2">
      <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-background px-2.5 focus-within:ring-2 focus-within:ring-ring/40">
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={l.search}
          aria-label={l.search}
          className="h-full min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
        />
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              aria-label={l.filter}
              className={cn(ICON_BUTTON, statuses.length > 0 && 'bg-secondary')}
            >
              <Filter aria-hidden="true" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="min-w-40">
          {(['active', 'draft'] as const).map((s) => (
            <DropdownMenuCheckboxItem
              key={s}
              checked={statuses.includes(s)}
              onCheckedChange={(checked) => handleStatus(s, checked === true)}
            >
              {s === 'active' ? l.active : l.draft}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="outline" size="icon" aria-label={l.sort} className={ICON_BUTTON}>
              <ArrowUpDown aria-hidden="true" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuRadioGroup value={sort} onValueChange={handleSort}>
            {SORTS.map((s, i) => (
              <span key={s} className="contents">
                {i === 2 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuRadioItem value={s} closeOnClick>
                  {sortLabel(s)}
                </DropdownMenuRadioItem>
              </span>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
