'use client'

import { type StockState, stockStateOf } from '@commerce/core/catalog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import MoneyInput from '@/components/fields/money-input'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'
import { productFormContent } from '@/data/product-form'
import { productSingleContent } from '@/data/product-form-single'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import type { VariantRow } from './form-state'
import StockHeldNote from './stock-held-note'

type Location = Awaited<ReturnType<typeof api.inventory.locations>>[number]

type StockLocationTableProps = {
  variant: VariantRow
  /** The store's low-stock threshold (`products.facets`); the default until it loads. */
  lowStockThreshold?: number | undefined
  onQuantity: (quantity: string) => void
}

/** Chip tone per stock state: good, needs attention soon, a problem, or not counted. */
const STOCK_TONE: Record<StockState, ChipTone> = {
  in_stock: 'success',
  low: 'attention',
  out: 'danger',
  unlimited: 'info',
}

/**
 * The Quantity table of a tracked product (Figma 1219:663): Location | Available with the stock
 * status chip, and what orders hold under it. The product form saves the selling (default) location's count, so that is the
 * row shown; other locations' stock is moved under Stock.
 */
export default function StockLocationTable({
  variant,
  lowStockThreshold,
  onQuantity,
}: StockLocationTableProps) {
  // Hooks
  const { inventory: formCopy } = useCopy(productFormContent)
  const { inventory: copy } = useCopy(productSingleContent)
  // A member without stock access still edits the count; the row then reads "Default location".
  const { data: locations } = useLoad<Location[]>(() => api.inventory.locations(), [])

  // Render logic
  const selling = locations?.find((l) => l.isDefault) ?? locations?.[0]
  const state = stockStateOf(
    { trackInventory: true, available: Number(variant.quantity) },
    lowStockThreshold,
  )

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table>
        <TableHeader className="bg-muted/40 text-caption">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-auto px-3 py-2 font-normal text-muted-foreground">
              {copy.location}
            </TableHead>
            <TableHead className="h-auto w-1/2 px-3 py-2 font-normal text-muted-foreground md:w-60">
              {copy.available}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="hover:bg-transparent">
            <TableCell className="px-3 py-2 whitespace-normal text-ink-strong">
              {selling?.name ?? copy.defaultLocation}
            </TableCell>
            <TableCell className="px-3 py-2 whitespace-normal">
              <div className="flex items-center gap-2">
                <MoneyInput
                  size="kit"
                  id="variant-quantity"
                  currency={false}
                  signed
                  value={variant.quantity}
                  disabled={variant.stock?.bundle}
                  onChange={onQuantity}
                  className="w-24"
                />
                <StatusChip tone={STOCK_TONE[state]}>{formCopy.stockStates[state]}</StatusChip>
              </div>
              <StockHeldNote variant={variant} className="mt-1" />
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  )
}
