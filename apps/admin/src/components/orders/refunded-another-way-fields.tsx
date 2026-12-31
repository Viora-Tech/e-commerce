'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import OptionSelect from '@/components/landed-cost/option-select'
import { orderDetailContent } from '@/data/order-detail'
import { orderCancelContent } from '@/data/order-edit'
import { useCopy } from '@/hooks/use-copy'
import { CANCEL_HAND_METHODS, type CancelHandMethod } from '@/lib/cancel-refund'

type RefundedAnotherWayFieldsProps = {
  method: CancelHandMethod
  onMethod: (method: CancelHandMethod) => void
  reference: string
  onReference: (reference: string) => void
  disabled?: boolean | undefined
}

/**
 * Cancel order's "Already refunded another way" (owner, 27 Dec 2026): how the money already
 * went back and an optional UPI / bank reference, under the chosen row. The method labels are
 * the payment card Refund dialog's, so both record a hand refund in the same words.
 */
export default function RefundedAnotherWayFields({
  method,
  onMethod,
  reference,
  onReference,
  disabled,
}: RefundedAnotherWayFieldsProps) {
  // Hooks
  const copy = useCopy(orderCancelContent)
  const { refundDialog } = useCopy(orderDetailContent)

  // Render logic
  const labels = Object.fromEntries(
    CANCEL_HAND_METHODS.map((m) => [m, refundDialog.methods[m]]),
  ) as Record<CancelHandMethod, string>

  return (
    <div className="mt-2 flex flex-col gap-2 pl-7 sm:flex-row">
      <Field className="sm:w-44">
        <FieldLabel htmlFor="cancel-refund-method">{copy.anotherWayMethod}</FieldLabel>
        <OptionSelect
          id="cancel-refund-method"
          options={CANCEL_HAND_METHODS}
          labels={labels}
          value={method}
          onChange={onMethod}
        />
      </Field>
      <Field className="sm:flex-1">
        <FieldLabel htmlFor="cancel-refund-reference">{copy.anotherWayReference}</FieldLabel>
        <Input
          id="cancel-refund-reference"
          className="font-mono"
          maxLength={80}
          autoComplete="off"
          value={reference}
          disabled={disabled}
          onChange={(e) => onReference(e.target.value)}
          placeholder={copy.anotherWayReferencePlaceholder}
        />
      </Field>
    </div>
  )
}
