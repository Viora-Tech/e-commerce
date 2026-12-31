'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { productFormContent } from '@/data/product-form'
import { productSingleContent } from '@/data/product-form-single'
import { useCopy } from '@/hooks/use-copy'
import type { VariantRow } from './form-state'

type SkuBarcodeFieldsProps = {
  sku: string
  barcode: string
  /** The Generate button is off until the product has a handle or title. */
  canGenerate: boolean
  onGenerate: () => void
  onVariant: (patch: Partial<VariantRow>) => void
}

/**
 * "This product has a SKU or barcode" (Figma 1219:1467): ticked shows SKU with Generate and
 * Barcode. It starts ticked when either one already has a value. Unticking only hides them.
 */
export default function SkuBarcodeFields({
  sku,
  barcode,
  canGenerate,
  onGenerate,
  onVariant,
}: SkuBarcodeFieldsProps) {
  // Hooks
  const { inventory: formCopy } = useCopy(productFormContent)
  const { inventory: copy } = useCopy(productSingleContent)
  const [open, setOpen] = useState(() => Boolean(sku.trim() || barcode.trim()))

  // Render logic
  return (
    <div className="flex flex-col gap-3">
      <Field orientation="horizontal">
        <Checkbox
          id="product-has-sku"
          checked={open}
          onCheckedChange={(value) => setOpen(Boolean(value))}
        />
        <FieldLabel
          htmlFor="product-has-sku"
          className="text-body leading-5 font-normal text-foreground"
        >
          {copy.hasSku}
        </FieldLabel>
      </Field>
      {open ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Field className="min-w-0">
            <FieldLabel htmlFor="variant-sku">{formCopy.sku}</FieldLabel>
            <div className="flex gap-2">
              <Input
                size="kit"
                id="variant-sku"
                className="font-mono"
                value={sku}
                onChange={(e) => onVariant({ sku: e.target.value })}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="outline"
                className="h-9 shrink-0"
                onClick={onGenerate}
                disabled={!canGenerate}
                title={formCopy.skuGenerateHelp}
              >
                {formCopy.skuGenerate}
              </Button>
            </div>
          </Field>
          <Field className="min-w-0">
            <FieldLabel htmlFor="variant-barcode">{formCopy.barcode}</FieldLabel>
            <Input
              size="kit"
              id="variant-barcode"
              className="font-mono"
              value={barcode}
              onChange={(e) => onVariant({ barcode: e.target.value })}
              autoComplete="off"
            />
          </Field>
        </div>
      ) : null}
    </div>
  )
}
