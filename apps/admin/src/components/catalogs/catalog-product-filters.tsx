'use client'

import type { CatalogProductFacets } from '@commerce/core'
import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'

export type CatalogProductFilter = { vendor?: string; productType?: string; tag?: string }

type CatalogProductFiltersProps = {
  facets: CatalogProductFacets | null
  filter: CatalogProductFilter
  onFilterChange: (filter: CatalogProductFilter) => void
}

type Key = keyof CatalogProductFilter

/**
 * Shopify's filter pills under the catalog table's search: Product vendor, Tagged with and
 * Product type, each a menu of the store's values with Clear; a picked value shows on its pill.
 */
export default function CatalogProductFilters({
  facets,
  filter,
  onFilterChange,
}: CatalogProductFiltersProps) {
  // Hooks
  const { priceTable: copy } = useCopy(catalogsContent)

  // Event handlers
  const handlePick = (key: Key, value: unknown) => {
    if (typeof value === 'string') onFilterChange({ ...filter, [key]: value })
  }
  const handleClear = (key: Key) => {
    const { [key]: _gone, ...rest } = filter
    onFilterChange(rest)
  }

  // Render logic
  const pills: { key: Key; label: string; values: string[] }[] = [
    { key: 'vendor', label: copy.filters.vendor, values: facets?.vendors ?? [] },
    { key: 'tag', label: copy.filters.tag, values: facets?.tags ?? [] },
    { key: 'productType', label: copy.filters.type, values: facets?.types ?? [] },
  ]

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2">
      {pills.map((p) => {
        const picked = filter[p.key]
        return (
          <DropdownMenu key={p.key}>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-caption text-ink-strong hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    picked && 'bg-secondary',
                  )}
                />
              }
            >
              {picked ? `${p.label}: ${picked}` : p.label}
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 min-w-48 overflow-y-auto">
              {p.values.length === 0 ? (
                <DropdownMenuItem disabled>{copy.filters.none}</DropdownMenuItem>
              ) : (
                <DropdownMenuRadioGroup
                  value={picked ?? ''}
                  onValueChange={(v) => handlePick(p.key, v)}
                >
                  {p.values.map((v) => (
                    <DropdownMenuRadioItem key={v} value={v}>
                      {v}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              )}
              {picked ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => handleClear(p.key)}>
                    {copy.filters.clear}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      })}
    </div>
  )
}
