'use client'

import { type StockState, stockStateOf } from '@commerce/core/catalog'
import MoneyInput from '@/components/fields/money-input'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'
import { productFormContent } from '@/data/product-form'
import { productSingleContent } from '@/data/product-form-single'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'

type Location = Awaited<ReturnType<typeof api.inventory.locations>>[number]

type StockLocationTableProps = {
  quantity: string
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
 * status chip. The product form saves the selling (default) location's count, so that is the
 * row shown; other locations' stock is moved under Stock.
 */
export default function StockLocationTable({
  quantity,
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
    { trackInventory: true, available: Number(quantity) },
    lowStockThreshold,
  )

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <table className="w-full text-body">
        <thead className="border-border border-b bg-muted/40 text-caption text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-normal">
              {copy.location}
            </th>
            <th scope="col" className="w-1/2 px-3 py-2 text-left font-normal md:w-60">
              {copy.available}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="px-3 py-2 text-ink-strong">{selling?.name ?? copy.defaultLocation}</td>
            <td className="px-3 py-2">
              <div className="flex items-center gap-2">
                <MoneyInput
                  size="kit"
                  id="variant-quantity"
                  currency={false}
                  value={quantity}
                  onChange={onQuantity}
                  className="w-24"
                />
                <StatusChip tone={STOCK_TONE[state]}>{formCopy.stockStates[state]}</StatusChip>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
