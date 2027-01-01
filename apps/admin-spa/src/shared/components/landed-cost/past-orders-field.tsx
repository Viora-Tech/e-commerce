'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { pastOrderCostsContent } from '@/data/purchasing'
import { useCopy } from '@/hooks/use-copy'

type PastOrdersFieldProps = {
  /** Unique per dialog, ties the label to the box. */
  id: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}

/**
 * "Also update the cost on orders already sold", off by default: when ticked, the caller runs
 * `updatePastOrders` after its save so sold lines with no or an estimated cost take the
 * landed cost.
 */
export default function PastOrdersField({ id, checked, onCheckedChange }: PastOrdersFieldProps) {
  // Hooks
  const copy = useCopy(pastOrderCostsContent)

  // Render logic
  return (
    <Field orientation="horizontal" className="items-start">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onCheckedChange(Boolean(v))} />
      <div className="flex flex-col gap-0.5">
        <FieldLabel htmlFor={id}>{copy.label}</FieldLabel>
        <FieldDescription>{copy.hint}</FieldDescription>
      </div>
    </Field>
  )
}
