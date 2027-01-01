'use client'

import { ChevronDown, ChevronUpIcon, ImageIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { TableCell, TableRow } from '@commerce/ui/shadcn/table'
import MoneyInput from '@/components/fields/money-input'
import { productFormContent } from '@/data/product-form'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { MediaItem } from './form-state'
import type { VariantGroup } from './variant-groups'
import { chosenItems } from './variant-images'

type VariantGroupRowProps = {
  group: VariantGroup
  open: boolean
  /** How many of the group's variants are ticked. */
  selectedCount: number
  /** The price all the group's variants share; '' when they differ. */
  price: string
  /** The group's picture: the first image one of its variants uses. */
  mediaIds: string[]
  media: MediaItem[]
  onToggle: () => void
  onSelect: (checked: boolean) => void
  /** Sets this price on every variant of the group. */
  onPrice: (price: string) => void
}

const CELL = 'border-b border-line px-3 py-2.5 text-body first:pl-5 last:pr-5'

/** "Pro · 5 variants · [₹ price for all] · 42": one value of the grouped option, with a price
 *  box that sets the whole group and a chevron that opens it to its variants. */
export default function VariantGroupRow({
  group,
  open,
  selectedCount,
  price,
  mediaIds,
  media,
  onToggle,
  onSelect,
  onPrice,
}: VariantGroupRowProps) {
  // Hooks
  const { variantGroups: copy } = useCopy(productFormContent)
  const fmt = useFormat()

  // Render logic
  const all = selectedCount > 0 && selectedCount === group.indexes.length
  const some = selectedCount > 0 && !all
  const name = group.value || copy.blank
  /* Prices differ: the empty box shows the range, typing one sets them all. */
  const range =
    group.minPrice == null || group.maxPrice == null
      ? copy.noPrice
      : `${fmt.money(group.minPrice)}–${fmt.money(group.maxPrice)}`
  const picture = chosenItems(mediaIds, media)[0]
  const Chevron = open ? ChevronUpIcon : ChevronDown

  return (
    <TableRow className={cn('border-0 hover:bg-transparent', open && 'bg-muted/40')}>
      <TableCell className={cn(CELL, 'w-10')}>
        <Checkbox
          aria-label={copy.selectGroup(name)}
          checked={all}
          indeterminate={some}
          onCheckedChange={(checked) => onSelect(Boolean(checked))}
        />
      </TableCell>
      <TableCell className={CELL}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 items-center gap-3 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
            {picture ? (
              // biome-ignore lint/performance/noImgElement: gallery thumbnails are already sized by the uploader.
              <img src={picture.url} alt="" className="size-full object-cover" />
            ) : (
              <ImageIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            )}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-ink-strong">{name}</span>
            <span className="text-caption text-muted-foreground">
              {copy.variants(group.indexes.length)}
            </span>
          </span>
        </button>
      </TableCell>
      <TableCell className={CELL}>
        <MoneyInput
          aria-label={copy.groupPrice(name)}
          value={price}
          placeholder={price ? undefined : range}
          onChange={onPrice}
        />
      </TableCell>
      <TableCell className={cn(CELL, 'tabular-nums text-ink-strong')}>
        {fmt.number(group.stock)}
      </TableCell>
      <TableCell className={cn(CELL, 'text-right')}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-expanded={open}
          aria-label={open ? copy.collapse(name) : copy.expand(name)}
          onClick={onToggle}
        >
          <Chevron aria-hidden="true" />
        </Button>
      </TableCell>
    </TableRow>
  )
}
