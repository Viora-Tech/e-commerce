'use client'

import { X } from '@commerce/ui/icons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import SearchField from '@/components/fields/search-field'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'

export type ItemsStatus = 'all' | 'active' | 'draft' | 'archived'

type CollectionItemsFiltersProps = {
  /** The search and status controls show while the filter button is on. */
  open: boolean
  query: string
  onQuery: (query: string) => void
  status: ItemsStatus
  onStatus: (status: ItemsStatus) => void
}

const STATUSES = ['all', 'active', 'draft', 'archived'] as const

/**
 * The row under Shopify's toolbar: search and status while filtering, then one chip per filter
 * in use with "Clear all".
 */
export default function CollectionItemsFilters({
  open,
  query,
  onQuery,
  status,
  onStatus,
}: CollectionItemsFiltersProps) {
  // Hooks
  const { items: copy } = useCopy(collectionDetailContent)

  // Helpers
  const statusName = (s: ItemsStatus) => (s === 'all' ? copy.statusAll : copy.statusNames[s])

  // Event handlers
  const handleClear = () => {
    onQuery('')
    onStatus('all')
  }

  // Render logic
  const text = query.trim()
  const chips = [
    text === '' ? null : { key: 'q', label: copy.searchChip(text), clear: () => onQuery('') },
    status === 'all'
      ? null
      : { key: 's', label: copy.statusChip(statusName(status)), clear: () => onStatus('all') },
  ].filter((c) => c !== null)
  const statusItems = Object.fromEntries(STATUSES.map((s) => [s, statusName(s)]))

  if (!open && chips.length === 0) return null

  return (
    <div className="flex flex-col gap-2">
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            size="sm"
            className="min-w-40 flex-1"
            aria-label={copy.search}
            placeholder={copy.search}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
          <Select
            items={statusItems}
            value={status}
            onValueChange={(s) => onStatus(String(s) as ItemsStatus)}
          >
            <SelectTrigger size="sm" aria-label={copy.status} className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {statusName(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <span
              key={c.key}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card pr-1 pl-2 text-caption text-foreground"
            >
              {c.label}
              <button
                type="button"
                onClick={c.clear}
                aria-label={copy.clearFilter}
                title={copy.clearFilter}
                className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={handleClear}
            className="rounded-sm text-caption text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {copy.clearAll}
          </button>
        </div>
      ) : null}
    </div>
  )
}
