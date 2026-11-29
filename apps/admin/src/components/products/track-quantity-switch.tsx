'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Switch } from '@commerce/ui/shadcn/switch'
import { productSingleContent } from '@/data/product-form-single'
import { useCopy } from '@/hooks/use-copy'

type TrackQuantitySwitchProps = {
  /** The variant's `trackInventory`: off means unlimited stock. */
  checked: boolean
  onChange: (track: boolean) => void
}

/** "Track quantity" on the right of the Inventory card's header (Figma 1219:663). */
export default function TrackQuantitySwitch({ checked, onChange }: TrackQuantitySwitchProps) {
  // Hooks
  const { inventory: copy } = useCopy(productSingleContent)

  // Render logic
  return (
    <Field orientation="horizontal" className="w-auto gap-2">
      <FieldLabel
        htmlFor="variant-track-quantity"
        className="text-body leading-5 font-normal text-foreground"
      >
        {copy.track}
      </FieldLabel>
      <Switch
        id="variant-track-quantity"
        checked={checked}
        onCheckedChange={(value) => onChange(Boolean(value))}
      />
    </Field>
  )
}
