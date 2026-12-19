'use client'

import type { InventoryReason } from '@commerce/core/catalog'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { productFormContent } from '@/data/product-form'
import { productSingleContent } from '@/data/product-form-single'
import { useCopy } from '@/hooks/use-copy'
import type { VariantRow } from './form-state'
import { generateSku } from './sku'
import SkuBarcodeFields from './sku-barcode-fields'
import StockLocationTable from './stock-location-table'
import TrackSerialsSwitch from './track-serials-switch'

type ProductStockSectionProps = {
  variant: VariantRow
  /** Product handle (or title when there is none yet), the stem of a generated SKU. */
  skuStem: string
  /** SKUs of the product's other variants, so a generated one never repeats them. */
  otherSkus: string[]
  /** The store's low-stock threshold (`products.facets`); the default until it loads. */
  lowStockThreshold?: number | undefined
  /** Quantity differs from what is saved, so a reason is needed. */
  quantityChanged: boolean
  reason: InventoryReason
  /** "Keep selling when out of stock": the product's pre-order switch (`preorderEnabled`). */
  keepSelling: boolean
  onVariant: (patch: Partial<VariantRow>) => void
  onReason: (reason: InventoryReason) => void
  onKeepSelling: (value: boolean) => void
  /** Every unit takes a serial number, scanned when it arrives and when it is packed. */
  trackSerials: boolean
  onTrackSerials: (value: boolean) => void
}

/**
 * The Inventory card's body for a product with no options (Figma 1219:663 / 1219:1467). The
 * "Track quantity" switch sits in the card header (`track-quantity-switch.tsx`): off is
 * unlimited stock, on shows the Quantity table and "Keep selling when out of stock".
 */
export default function ProductStockSection({
  variant,
  skuStem,
  otherSkus,
  lowStockThreshold,
  quantityChanged,
  reason,
  keepSelling,
  onVariant,
  onReason,
  onKeepSelling,
  trackSerials,
  onTrackSerials,
}: ProductStockSectionProps) {
  // Hooks
  const { inventory: formCopy } = useCopy(productFormContent)
  const { inventory: copy } = useCopy(productSingleContent)

  // Event handlers
  const handleGenerateSku = () =>
    onVariant({ sku: generateSku(skuStem, variant.optionValues, otherSkus) })

  // Render logic
  const reasonItems = Object.fromEntries(formCopy.reasons.map((r) => [r.value, r.label]))
  const tracked = variant.trackInventory

  return (
    <div className="flex flex-col gap-4">
      {tracked ? (
        <StockLocationTable
          quantity={variant.quantity}
          lowStockThreshold={lowStockThreshold}
          onQuantity={(quantity) => onVariant({ quantity })}
        />
      ) : (
        <p className="text-caption text-muted-foreground">{copy.notTracked}</p>
      )}

      {/* Feeds stock history; small, and only once the count has changed. */}
      {tracked && quantityChanged ? (
        <Field orientation="horizontal" className="gap-3">
          <FieldLabel
            htmlFor="inventory-reason"
            className="shrink-0 text-caption font-normal text-muted-foreground"
          >
            {formCopy.reason}
          </FieldLabel>
          <Select
            items={reasonItems}
            value={reason}
            onValueChange={(r) => onReason(r as InventoryReason)}
          >
            <SelectTrigger size="sm" id="inventory-reason" className="min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {formCopy.reasons.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : null}

      {tracked ? (
        <Field orientation="horizontal" className="items-start">
          <Checkbox
            id="product-keep-selling"
            checked={keepSelling}
            onCheckedChange={(value) => onKeepSelling(Boolean(value))}
          />
          <div className="flex flex-col gap-0.5">
            <FieldLabel
              htmlFor="product-keep-selling"
              className="text-body leading-5 font-normal text-foreground"
            >
              {copy.keepSelling}
            </FieldLabel>
            {keepSelling ? <FieldDescription>{copy.keepSellingHelp}</FieldDescription> : null}
          </div>
        </Field>
      ) : null}

      <TrackSerialsSwitch checked={trackSerials} onChange={onTrackSerials} />

      <SkuBarcodeFields
        sku={variant.sku}
        barcode={variant.barcode}
        canGenerate={Boolean(skuStem.trim())}
        onGenerate={handleGenerateSku}
        onVariant={onVariant}
      />
    </div>
  )
}
