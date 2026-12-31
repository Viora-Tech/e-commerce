'use client'

import { ChevronDown } from '@commerce/ui/icons'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useId, useState } from 'react'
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
 * the edit order's line discount control. The server works the amounts out again. Folded away
 * until opened (owner, 27 Dec 2026), its header showing "₹X kept" once a charge is set; it
 * stays open while the charge typed is not valid, so the error is never hidden.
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
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleMode = (mode: ChargeMode) =>
    onChange({ ...value, mode, typed: mode === 'percent' ? '5' : '' })

  // Render logic
  const chargePaise = previewChargePaise(value, refundablePaise)
  const showError = value.on && value.typed.trim() !== '' && chargePaise === null
  // A charge that is on but not valid keeps the fold open: the red button waits on it.
  const mustStayOpen = value.on && chargePaise === null

  return (
    <Collapsible
      open={open || mustStayOpen}
      onOpenChange={setOpen}
      className="rounded-lg border border-border"
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex-1 text-body font-medium text-ink-strong">{copy.toggle}</span>
        {value.on && chargePaise !== null ? (
          <span className="text-body tabular-nums text-muted-foreground">
            {copy.kept(fmt.money(chargePaise))}
          </span>
        ) : null}
        <ChevronDown
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform group-data-[panel-open]:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-3 px-3 pb-2.5">
          <div className="flex items-center gap-3">
            <Switch
              id={switchId}
              checked={value.on}
              disabled={disabled}
              onCheckedChange={(on) => onChange({ ...value, on })}
            />
            <FieldLabel htmlFor={switchId} className="text-body font-normal text-muted-foreground">
              {copy.hint}
            </FieldLabel>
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
      </CollapsibleContent>
    </Collapsible>
  )
}
