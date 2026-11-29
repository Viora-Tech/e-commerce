'use client'

import { ChevronDown, Filter, Search, XIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import SearchField from '@/components/fields/search-field'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'

type VariantToolbarProps = {
  query: string
  /** Names of the options that build the matrix, in order. */
  optionNames: string[]
  /** Index into `optionNames`, or null for a flat list. */
  groupBy: number | null
  onQuery: (query: string) => void
  onGroupBy: (groupBy: number | null) => void
}

const NONE = 'none'

/** Above the variants table (Shopify layout): a "Group by" pill on the left, and a small
 *  search/filter button on the right that opens the search field. */
export default function VariantToolbar({
  query,
  optionNames,
  groupBy,
  onQuery,
  onGroupBy,
}: VariantToolbarProps) {
  // Hooks
  const { variantGroups: copy } = useCopy(productFormContent)
  const [searching, setSearching] = useState(false)

  // Event handlers
  const handleGroupBy = (value: string) => onGroupBy(value === NONE ? null : Number(value))

  const handleClose = () => {
    onQuery('')
    setSearching(false)
  }

  // Render logic
  const canGroup = optionNames.length >= 2
  const open = searching || query !== ''
  const current = groupBy == null ? copy.noGrouping : (optionNames[groupBy] ?? copy.noGrouping)

  return (
    <div className="flex min-h-8 flex-wrap items-center gap-3">
      {canGroup ? (
        <div className="flex items-center gap-2 text-body text-muted-foreground">
          <span>{copy.groupBy}</span>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  className="rounded-full px-2.5 text-ink-strong"
                />
              }
            >
              {current}
              <ChevronDown aria-hidden="true" className="text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-40">
              <DropdownMenuRadioGroup
                value={groupBy == null ? NONE : String(groupBy)}
                onValueChange={(v) => handleGroupBy(String(v))}
              >
                {optionNames.map((name, i) => (
                  <DropdownMenuRadioItem key={name} value={String(i)} closeOnClick>
                    {name}
                  </DropdownMenuRadioItem>
                ))}
                <DropdownMenuRadioItem value={NONE} closeOnClick>
                  {copy.noGrouping}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      {open ? (
        <div className="ml-auto flex min-w-48 flex-1 items-center gap-2 sm:max-w-80">
          <SearchField
            size="sm"
            className="flex-1"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && handleClose()}
            placeholder={copy.search}
            aria-label={copy.search}
            autoFocus
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copy.closeSearch}
            onClick={handleClose}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto gap-1 px-2"
          aria-label={copy.openSearch}
          title={copy.openSearch}
          onClick={() => setSearching(true)}
        >
          <Search aria-hidden="true" />
          <Filter aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}
