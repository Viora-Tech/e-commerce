'use client'

import DataCard from '@/components/layout/data-card'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'
import type { ProductFormState } from './form-state'
import ProductPreorderSection from './product-preorder-section'
import TrackSerialsSwitch from './track-serials-switch'

type VariantsStockCardsProps = {
  form: ProductFormState
  /** A gift card is never a unit with a serial: no switch. */
  giftCard: boolean
  depositError?: string | undefined
  onPatch: (patch: Partial<ProductFormState>) => void
}

/** Under the variants of a product with options: its serial numbers switch and its pre-order. */
export default function VariantsStockCards({
  form,
  giftCard,
  depositError,
  onPatch,
}: VariantsStockCardsProps) {
  // Hooks
  const copy = useCopy(productFormContent)

  // Render logic
  return (
    <>
      {giftCard ? null : (
        <DataCard title={copy.inventory.heading}>
          <TrackSerialsSwitch
            checked={form.trackSerials}
            onChange={(trackSerials) => onPatch({ trackSerials })}
          />
        </DataCard>
      )}
      <DataCard title={copy.preorder.heading}>
        <ProductPreorderSection form={form} depositError={depositError} onPatch={onPatch} />
      </DataCard>
    </>
  )
}
