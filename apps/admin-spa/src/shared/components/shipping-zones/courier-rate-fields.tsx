'use client'

import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import AppStoreLink from '@/components/apps/app-store-link'
import ChoiceField from '@/components/apps/gst-invoices/choice-field'
import MoneyInput from '@/components/fields/money-input'
import { shippingRatesContent } from '@/data/shipping-rates'
import { useCopy } from '@/hooks/use-copy'
import type { AbroadCourier, RateDraft } from './form-state'

type CourierRateFieldsProps = {
  draft: RateDraft
  /** Connected courier apps that ship abroad. */
  couriers: readonly AbroadCourier[]
  onChange: (patch: Partial<RateDraft>) => void
  /** Why the rate cannot be saved yet (no courier picked). */
  error?: string | undefined
}

/**
 * A "Calculated by courier" rate's own fields: the courier that prices it live and the
 * handling fee added on top. With no courier that ships abroad connected, a way to find one.
 */
export default function CourierRateFields({
  draft,
  couriers,
  onChange,
  error,
}: CourierRateFieldsProps) {
  // Hooks
  const ratesCopy = useCopy(shippingRatesContent)

  // Early returns
  const copy = ratesCopy.rate.courier
  const known = couriers.some((c) => c.id === draft.courierAppId)
  // A saved rate whose courier was disconnected still shows what it names.
  const options = [
    ...couriers.map((c) => ({ value: c.id, label: c.label })),
    ...(draft.courierAppId && !known
      ? [{ value: draft.courierAppId, label: draft.courierAppId }]
      : []),
  ]

  if (options.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-muted/40 p-3">
        <p className="text-body text-ink-strong">{copy.none}</p>
        <AppStoreLink category="shipping" size="sm">
          {copy.connect}
        </AppStoreLink>
      </div>
    )
  }

  // Render logic
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <ChoiceField
          id="rate-courier"
          label={copy.app}
          value={draft.courierAppId}
          options={options}
          onChange={(courierAppId) => onChange({ courierAppId })}
          help={error ? undefined : copy.appHelp}
        />
        {error ? <FieldError>{error}</FieldError> : null}
      </div>
      <Field>
        <FieldLabel htmlFor="rate-handling">{copy.handlingFee}</FieldLabel>
        <div className="max-w-48">
          <MoneyInput
            size="lg"
            id="rate-handling"
            value={draft.handlingFee}
            onChange={(handlingFee) => onChange({ handlingFee })}
          />
        </div>
        <FieldDescription>{copy.handlingFeeHelp}</FieldDescription>
      </Field>
      <p className="text-caption text-muted-foreground">{copy.weightNote}</p>
    </>
  )
}
