'use client'

import { variantTitle } from '@commerce/core/catalog'
import { cn } from '@commerce/ui/lib/utils'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { TableCell, TableRow } from '@commerce/ui/shadcn/table'
import MoneyInput from '@/components/fields/money-input'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { productFormContent } from '@/data/product-form'
import { variantBoxContent } from '@/data/variant-box'
import { useCopy } from '@/hooks/use-copy'
import type { MediaItem, VariantRow } from './form-state'
import StockHeldNote from './stock-held-note'
import VariantImagePicker from './variant-image-picker'
import ZeroPriceWarning from './zero-price-warning'

type VariantMatrixRowProps = {
  variant: VariantRow
  media: MediaItem[]
  /** Drawn under a group row: indented with a smaller picture, the grouped value still in the title. */
  nested: boolean
  selected: boolean
  onSelect: (checked: boolean) => void
  onChange: (patch: Partial<VariantRow>) => void
  /** The variant's own page; null for a variant added since the last save (it has none yet). */
  href: string | null
  /** Files uploaded from a variant's images dialog join the product gallery. */
  onAddMedia: (items: MediaItem[]) => void
}

/** Same grid as ResourceTable's body: rows on lighter hairlines. */
const CELL = 'border-b border-line px-3 py-2 text-body first:pl-5 last:pr-5'

/** One variant of the matrix (Shopify layout): picture and name, price and stock edited in place.
 *  The name opens the variant's own page for MRP, SKU and everything else. */
export default function VariantMatrixRow({
  variant: v,
  media,
  nested,
  selected,
  onSelect,
  onChange,
  href,
  onAddMedia,
}: VariantMatrixRowProps) {
  // Hooks
  const {
    variants: { columns: copy, ...variantsCopy },
    variantBulk: bulkCopy,
  } = useCopy(productFormContent)
  const boxCopy = useCopy(variantBoxContent)

  // Render logic
  const title = variantTitle(v.optionValues)

  return (
    <TableRow className="border-0 hover:bg-transparent">
      <TableCell className={cn(CELL, 'w-10', nested && 'pl-10')}>
        <Checkbox
          aria-label={bulkCopy.selectOne(title)}
          checked={selected}
          onCheckedChange={(checked) => onSelect(Boolean(checked))}
        />
      </TableCell>
      <TableCell className={cn(CELL, 'font-medium text-ink-strong')}>
        <span className="flex min-w-0 items-center gap-3">
          <VariantImagePicker
            media={media}
            mediaIds={v.mediaIds}
            label={title}
            size={nested ? 'sm' : 'md'}
            onChange={(mediaIds) => onChange({ mediaIds })}
            onAddMedia={onAddMedia}
          />
          {href ? (
            <Link href={href} className="truncate hover:underline" title={variantsCopy.edit}>
              {title}
            </Link>
          ) : (
            // Added since the last save: no page yet. Price, image and stock still edit here.
            <span className="truncate" title={variantsCopy.saveFirst}>
              {title}
            </span>
          )}
          {v.hiddenOnStore ? (
            <StatusChip tone="neutral" variant="outline">
              {variantsCopy.hidden}
            </StatusChip>
          ) : null}
          {v.preorderAllowed ? null : (
            <StatusChip tone="neutral" variant="outline">
              {variantsCopy.noPreorder}
            </StatusChip>
          )}
          {/* A variant that ships in its own box, not the product's package (#1517). */}
          {v.boxOwn && v.requiresShipping ? (
            <StatusChip tone="neutral" variant="outline">
              {boxCopy.chip}
            </StatusChip>
          ) : null}
        </span>
      </TableCell>
      <TableCell className={CELL}>
        <MoneyInput
          aria-label={`${copy.price} ${title}`}
          value={v.price}
          onChange={(price) => onChange({ price })}
        />
        <ZeroPriceWarning variant={v} className="mt-0.5" />
      </TableCell>
      <TableCell className={CELL}>
        <MoneyInput
          aria-label={`${copy.available} ${title}`}
          currency={false}
          signed
          className="w-20"
          value={v.quantity}
          // A variant made from other items has no count of its own to edit.
          disabled={!v.trackInventory || v.stock?.bundle}
          onChange={(quantity) => onChange({ quantity })}
        />
        <StockHeldNote variant={v} className="mt-0.5" />
      </TableCell>
      <TableCell className={CELL} />
    </TableRow>
  )
}
