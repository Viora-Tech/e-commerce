'use client'

import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useId } from 'react'
import MoneyInput from '@/components/fields/money-input'
import PillTabs from '@/components/layout/pill-tabs'
import { orderCancelContent } from '@/data/order-edit'
import { useCopy, useFormat } from '@/hooks/use-copy'
import {
  type CancellationChargeDraft,
  type ChargeMode,
  previewChargePaise,
} from '@/lib/cancellation-charge'

type CancellationChargeFieldProps = {
  value: CancellationChargeDraft
  onChange: (value: CancellationChargeDraft) => void
  /** What is left to refund on the order, the base of a percent. */
  refundablePaise: number
  disabled?: boolean | undefined
}

/**
 * Cancel order's "Keep a cancellation charge" (owner, 22 Dec 2026): a switch, then Percent
 * (5 to start) or Amount, with the live split "Keep ₹X · Refund ₹Y". Percent and Amount are
 * the edit order's line discount control. The server works the amounts out again.
 */
export default function CancellationChargeField({
  value,
  onChange,
  refundablePaise,
  disabled,
}: CancellationChargeFieldProps) {
  // Hooks
  const { charge: copy } = useCopy(orderCancelContent)
  const fmt = useFormat()
  const switchId = useId()
  const fieldId = useId()

  // Event handlers
  const handleMode = (mode: ChargeMode) =>
    onChange({ ...value, mode, typed: mode === 'percent' ? '5' : '' })

  // Render logic
  const chargePaise = previewChargePaise(value, refundablePaise)
  const showError = value.on && value.typed.trim() !== '' && chargePaise === null

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border px-3 py-2.5">
      <div className="flex items-start gap-3">
        <Switch
          id={switchId}
          checked={value.on}
          disabled={disabled}
          onCheckedChange={(on) => onChange({ ...value, on })}
        />
        <span className="flex flex-col gap-0.5">
          <FieldLabel htmlFor={switchId} className="text-body font-medium text-ink-strong">
            {copy.toggle}
          </FieldLabel>
          <span className="text-caption text-muted-foreground">{copy.hint}</span>
        </span>
      </div>
      {value.on ? (
        <div className="flex flex-col gap-2 pl-11">
          <PillTabs<ChargeMode>
            variant="segmented"
            value={value.mode}
            onChange={handleMode}
            label={copy.toggle}
            tabs={[
              { value: 'percent', label: copy.percent },
              { value: 'amount', label: copy.amount },
            ]}
          />
          <Field data-invalid={showError || undefined}>
            <FieldLabel htmlFor={fieldId}>
              {value.mode === 'percent' ? copy.percentLabel : copy.amountLabel}
            </FieldLabel>
            {value.mode === 'amount' ? (
              <MoneyInput
                id={fieldId}
                value={value.typed}
                invalid={showError}
                disabled={disabled}
                onChange={(typed) => onChange({ ...value, typed })}
              />
            ) : (
              <Input
                id={fieldId}
                type="number"
                min={0.01}
                max={99.99}
                step="any"
                value={value.typed}
                aria-invalid={showError || undefined}
                disabled={disabled}
                onChange={(e) => onChange({ ...value, typed: e.target.value })}
                className="tabular-nums sm:w-32"
              />
            )}
            {chargePaise !== null ? (
              <FieldDescription className="tabular-nums">
                {copy.split(fmt.money(chargePaise), fmt.money(refundablePaise - chargePaise))}
              </FieldDescription>
            ) : showError ? (
              <FieldError>{copy.invalid(fmt.money(refundablePaise))}</FieldError>
            ) : null}
          </Field>
        </div>
      ) : null}
    </div>
  )
}
