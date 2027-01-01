'use client'

import { ArrowDown, ArrowUp, ArrowUpDown } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'

export type CatalogProductSort = 'title-asc' | 'title-desc'

type CatalogProductSortMenuProps = {
  sort: CatalogProductSort
  onSortChange: (sort: CatalogProductSort) => void
}

/** The table's sort icon: product title A–Z or Z–A, as Shopify's. */
export default function CatalogProductSortMenu({
  sort,
  onSortChange,
}: CatalogProductSortMenuProps) {
  // Hooks
  const { priceTable: copy } = useCopy(catalogsContent)

  // Event handlers
  const handleSort = (next: unknown) => {
    if (next === 'title-asc' || next === 'title-desc') onSortChange(next)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={copy.filters.sort}
            className="size-8 rounded-lg"
          >
            <ArrowUpDown aria-hidden="true" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuRadioGroup value={sort} onValueChange={handleSort}>
          <DropdownMenuRadioItem value="title-asc">
            <ArrowUp aria-hidden="true" />
            {copy.filters.az}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="title-desc">
            <ArrowDown aria-hidden="true" />
            {copy.filters.za}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
