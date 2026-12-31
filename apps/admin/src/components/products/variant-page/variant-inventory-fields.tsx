'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import MoneyInput from '@/components/fields/money-input'
import SwitchRow from '@/components/fields/switch-row'
import Link from '@/components/layout/link'
import { madeFromContent } from '@/data/made-from-items'
import { productFormContent } from '@/data/product-form'
import { variantPageContent } from '@/data/variant-page'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { VariantRow } from '../form-state'
import StockHeldNote from '../stock-held-note'
import type { VariantPreorderContext } from '../variant-preorder-limit'

type VariantInventoryFieldsProps = {
  productId: string
  draft: VariantRow
  onPatch: (patch: Partial<VariantRow>) => void
  /** Fills the SKU from the product and this variant's option values. */
  onGenerateSku: () => void
  /** Whether the product takes pre-orders and the limit a blank field uses (#1536). */
  preorder: VariantPreorderContext
  /**
   * Made from other items: the items as one line ("Hub ×1, Short cable ×1"); its own count is
   * then read-only. Null when it keeps its own stock.
   */
  madeFrom: string | null
}

/**
 * The variant page's Inventory card: SKU, barcode, stock at the default location (every location
 * in the bulk editor), whether stock is counted, and pre-order with the variant's own limit.
 */
export default function VariantInventoryFields({
  productId,
  draft,
  onPatch,
  onGenerateSku,
  preorder,
  madeFrom,
}: VariantInventoryFieldsProps) {
  // Hooks
  const { inventory } = useCopy(productFormContent)
  const pageCopy = useCopy(variantPageContent)
  const madeCopy = useCopy(madeFromContent)
  const fmt = useFormat()

  // Render logic
  const copy = pageCopy.fields
  const { inherited } = preorder
  const limitPlaceholder =
    inherited.from === 'campaign'
      ? copy.preorderLimitFromCampaign
      : inherited.limit == null
        ? copy.preorderLimitNone
        : copy.preorderLimitFromProduct(fmt.number(inherited.limit))

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="variant-sku">{inventory.sku}</FieldLabel>
          <div className="flex gap-2">
            <Input
              size="kit"
              id="variant-sku"
              className="font-mono"
              value={draft.sku}
              onChange={(e) => onPatch({ sku: e.target.value })}
              autoComplete="off"
            />
            <Button
              type="button"
              variant="outline"
              className="h-9 shrink-0"
              onClick={onGenerateSku}
              title={inventory.skuGenerateHelp}
            >
              {inventory.skuGenerate}
            </Button>
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="variant-barcode">{inventory.barcode}</FieldLabel>
          <Input
            size="kit"
            id="variant-barcode"
            className="font-mono"
            value={draft.barcode}
            onChange={(e) => onPatch({ barcode: e.target.value })}
            autoComplete="off"
          />
        </Field>
      </div>
      <SwitchRow
        id="variant-track"
        label={copy.track}
        description={copy.trackHelp}
        checked={draft.trackInventory}
        onChange={(trackInventory) => onPatch({ trackInventory })}
        weight="normal"
      />
      {madeFrom && draft.trackInventory ? (
        <p className="text-body">
          {madeCopy.madeFrom(madeFrom)} {madeCopy.canSell(fmt.number(Number(draft.quantity) || 0))}
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-4">
          <Field className="min-w-0 flex-1 md:max-w-[12rem]">
            <FieldLabel htmlFor="variant-quantity">{inventory.available}</FieldLabel>
            {draft.trackInventory ? (
              <MoneyInput
                size="kit"
                id="variant-quantity"
                currency={false}
                signed
                value={draft.quantity}
                onChange={(quantity) => onPatch({ quantity })}
              />
            ) : (
              <Input size="kit" id="variant-quantity" value={inventory.unlimitedValue} readOnly />
            )}
          </Field>
          {draft.trackInventory ? (
            <Button
              variant="link"
              className="h-9 px-0"
              nativeButton={false}
              render={
                <Link href={routes.products.bulkEdit([productId], { reason: 'correction' })} />
              }
            >
              {pageCopy.inventory.byLocation}
            </Button>
          ) : null}
          <StockHeldNote variant={draft} className="-mt-2 w-full" />
        </div>
      )}
      <SwitchRow
        id="variant-preorder"
        label={copy.preorder}
        description={copy.preorderHelp}
        checked={draft.preorderAllowed}
        onChange={(preorderAllowed) => onPatch({ preorderAllowed })}
        weight="normal"
      />
      {preorder.on && draft.preorderAllowed ? (
        <Field>
          <FieldLabel htmlFor="variant-preorder-limit">{copy.preorderLimit}</FieldLabel>
          <Input
            size="kit"
            id="variant-preorder-limit"
            value={draft.preorderLimit}
            placeholder={limitPlaceholder}
            onChange={(e) => onPatch({ preorderLimit: e.target.value.replace(/\D/g, '') })}
            autoComplete="off"
            inputMode="numeric"
            className="md:max-w-[12rem]"
          />
          <FieldDescription>{copy.preorderLimitHelp}</FieldDescription>
        </Field>
      ) : null}
    </div>
  )
}
