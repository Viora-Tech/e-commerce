'use client'

import { parseRupees } from '@commerce/money'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useId, useState } from 'react'
import type { DraftFormState, DraftShippingRate } from '@/components/drafts/draft-form-state'
import {
  type DraftRatesState,
  useDraftShippingRates,
} from '@/components/drafts/use-draft-shipping-rates'
import MoneyInput from '@/components/fields/money-input'
import FormDialog from '@/components/layout/form-dialog'
import { draftAbroadContent } from '@/data/draft-abroad'
import { draftEditorContent } from '@/data/drafts'
import { useCopy, useFormat } from '@/hooks/use-copy'

type DraftShippingDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The draft as typed: its lines and address are what the rates are asked for. */
  form: DraftFormState
  /** The subtotal after the discount: rate bands and "free above" read it. */
  valuePaise: number
  /** The rate picked (null: a typed charge) and the charge the customer pays. */
  onApply: (shippingPaise: number, rate: DraftShippingRate | null) => void
}

/** The custom rate's radio value; a rate's own is its id. */
const CUSTOM = '__custom'

/** The rates the quote offers (none while loading, failed or for India). */
const optionsOf = (rates: DraftRatesState) =>
  rates.kind === 'done' && rates.quote.kind === 'rates' ? rates.quote.options : []

const paiseToText = (paise: number) => (paise > 0 ? (paise / 100).toFixed(2) : '')

/**
 * "Add shipping" on a draft (audit #29): the delivery charge the customer pays. An address
 * abroad also lists the market's rates for it, a "Calculated by courier" rate as one line per
 * courier service at its live price (as checkout offers them), with "Custom rate" below. India
 * keeps the typed charge.
 */
export default function DraftShippingDialog({
  open,
  onOpenChange,
  form,
  valuePaise,
  onApply,
}: DraftShippingDialogProps) {
  // Hooks
  const { totals: copy } = useCopy(draftEditorContent)
  const { shipping: abroad } = useCopy(draftAbroadContent)
  const fmt = useFormat()
  const amountId = useId()
  const radioId = useId()
  const rates = useDraftShippingRates(open, form, valuePaise)
  const [amount, setAmount] = useState('')
  const [picked, setPicked] = useState(CUSTOM)

  // biome-ignore lint/correctness/useExhaustiveDependencies: the fields start from the draft each time the dialog opens.
  useEffect(() => {
    if (!open) return
    setAmount(paiseToText(form.shippingPaise))
    setPicked(form.shippingRate?.rateId ?? CUSTOM)
  }, [open])

  // Event handlers
  const handleSubmit = () => {
    const option = optionsOf(rates).find((o) => o.rateId === picked)
    if (option) {
      const { pricePaise, ...rate } = option
      onApply(pricePaise, rate)
    } else {
      onApply(parseRupees(amount) ?? 0, null)
    }
    onOpenChange(false)
  }

  // Render logic
  const options = optionsOf(rates)
  const option = options.find((o) => o.rateId === picked) ?? null
  const valid = option !== null || amount.trim() === '' || parseRupees(amount) !== null
  const status =
    rates.kind === 'loading'
      ? abroad.loading
      : rates.kind === 'failed'
        ? abroad.failed
        : rates.kind === 'off' && rates.reason === 'no_address'
          ? abroad.noAddress
          : rates.kind === 'done' && rates.quote.kind === 'none'
            ? rates.quote.courierUnavailable
              ? abroad.courierUnavailable
              : abroad.none
            : null
  const listed = rates.kind !== 'off' || rates.reason === 'no_address'

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.shippingDialog.title}
      submitLabel={copy.shippingDialog.apply}
      cancelLabel={copy.shippingDialog.cancel}
      submitDisabled={!valid}
      onSubmit={handleSubmit}
    >
      {listed ? (
        <div className="flex flex-col gap-3">
          <p className="text-body-strong text-foreground">{abroad.rates}</p>
          {status ? (
            <p className="flex items-center gap-2 text-body text-muted-foreground">
              {rates.kind === 'loading' ? <Spinner className="size-4" /> : null}
              {status}
            </p>
          ) : null}
          <RadioGroup
            value={picked}
            onValueChange={(v) => setPicked(String(v))}
            className="flex flex-col gap-2"
          >
            {options.map((o) => (
              <label
                key={o.rateId}
                htmlFor={`${radioId}-${o.rateId}`}
                className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-body has-data-checked:border-primary"
              >
                <RadioGroupItem id={`${radioId}-${o.rateId}`} value={o.rateId} className="mt-0.5" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-foreground">{o.name}</span>
                  <span className="text-caption text-muted-foreground">
                    {[
                      o.minTransitDays != null && o.maxTransitDays != null
                        ? abroad.days(o.minTransitDays, o.maxTransitDays)
                        : null,
                      o.courier ? abroad.viaCourier : o.zoneName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{fmt.money(o.pricePaise)}</span>
              </label>
            ))}
            <label
              htmlFor={`${radioId}-custom`}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-body has-data-checked:border-primary"
            >
              <RadioGroupItem id={`${radioId}-custom`} value={CUSTOM} />
              <span className="text-foreground">{abroad.custom}</span>
            </label>
          </RadioGroup>
        </div>
      ) : null}
      {option ? null : (
        <Field>
          <FieldLabel htmlFor={amountId}>{copy.shippingDialog.amount}</FieldLabel>
          <MoneyInput id={amountId} value={amount} onChange={setAmount} />
          <FieldDescription>{copy.shippingDialog.help}</FieldDescription>
        </Field>
      )}
    </FormDialog>
  )
}
