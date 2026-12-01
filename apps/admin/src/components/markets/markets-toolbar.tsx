'use client'

import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

export type MarketStatus = 'active' | 'draft'
export type MarketSortField = 'name' | 'created' | 'status'
export type MarketSort = `${MarketSortField}-${'asc' | 'desc'}`

type MarketsToolbarProps = {
  query: string
  onQueryChange: (query: string) => void
  statuses: MarketStatus[]
  onStatusesChange: (statuses: MarketStatus[]) => void
  sort: MarketSort
  onSortChange: (sort: MarketSort) => void
}

const FIELDS: MarketSortField[] = ['name', 'created', 'status']
const ICON_BUTTON = 'size-8 rounded-lg'

/**
 * The bar above Shopify's markets table: one search box across the width ("Search in all
 * markets"), then a filter and a sort icon button. Filter picks Active / Draft; sort is Shopify's
 * "Sort by" Market name, Created or Status, then A–Z or Z–A.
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

  // Event handlers
  const handleStatus = (status: MarketStatus, checked: boolean) =>
    onStatusesChange(checked ? [...statuses, status] : statuses.filter((s) => s !== status))
  const handleField = (next: unknown) => {
    const dir = sort.endsWith('desc') ? 'desc' : 'asc'
    if (FIELDS.includes(next as MarketSortField)) onSortChange(`${next as MarketSortField}-${dir}`)
  }
  const handleDir = (next: unknown) => {
    const field = sort.split('-')[0] as MarketSortField
    if (next === 'asc' || next === 'desc') onSortChange(`${field}-${next}`)
  }

  // Render logic
  const l = copy.list
  const [field, dir] = sort.split('-') as [MarketSortField, 'asc' | 'desc']
  const fieldLabel: Record<MarketSortField, string> = {
    name: l.sortName,
    created: l.sortCreated,
    status: l.sortStatus,
  }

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
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{l.sortBy}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={field} onValueChange={handleField}>
              {FIELDS.map((f) => (
                <DropdownMenuRadioItem key={f} value={f}>
                  {fieldLabel[f]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={dir} onValueChange={handleDir}>
            <DropdownMenuRadioItem value="asc">
              <ArrowUp aria-hidden="true" />
              {l.az}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="desc">
              <ArrowDown aria-hidden="true" />
              {l.za}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
