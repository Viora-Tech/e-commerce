'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import CourierAdvancedFields from '@/components/apps/shared/courier-advanced-fields'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { bluedartAppContent } from '@/data/bluedart'
import { useCopy } from '@/hooks/use-copy'

type ConnectAdvancedFieldsProps = {
  values: FieldValues
  onField: (key: string, value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The rarely-touched fields: base URL, Surface instead of Apex, pickup with every waybill, and
 *  the pickup address for "Schedule pickup". Collapsed so the guided fields stay the story. */
export default function ConnectAdvancedFields({
  values,
  onField,
  open,
  onOpenChange,
}: ConnectAdvancedFieldsProps) {
  // Hooks
  const { connect } = useCopy(bluedartAppContent)

  // Render logic
  const copy = connect.advanced
  const registerPickup = values.registerPickup !== 'false'

  return (
    <CourierAdvancedFields
      providerId="bluedart"
      copy={copy}
      baseUrl={values.baseUrl ?? ''}
      onField={onField}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Field orientation="horizontal" className="justify-between">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="bluedart-surfaceMode" className="font-normal">
            {copy.surfaceLabel}
          </FieldLabel>
          <FieldDescription>{copy.surfaceHelp}</FieldDescription>
        </div>
        <Switch
          id="bluedart-surfaceMode"
          checked={values.surfaceMode === 'true'}
          onCheckedChange={(v) => onField('surfaceMode', v ? 'true' : 'false')}
        />
      </Field>
      <Field orientation="horizontal" className="justify-between">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="bluedart-registerPickup" className="font-normal">
            {copy.registerPickupLabel}
          </FieldLabel>
          <FieldDescription>{copy.registerPickupHelp}</FieldDescription>
        </div>
        <Switch
          id="bluedart-registerPickup"
          checked={registerPickup}
          onCheckedChange={(v) => onField('registerPickup', v ? 'true' : 'false')}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="bluedart-pickupAddress">{copy.pickupAddressLabel}</FieldLabel>
        <Input
          size="lg"
          id="bluedart-pickupAddress"
          autoComplete="street-address"
          value={values.pickupAddress ?? ''}
          onChange={(e) => onField('pickupAddress', e.target.value)}
        />
        <FieldDescription>{copy.pickupAddressHelp}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="bluedart-pickupPhone">{copy.pickupPhoneLabel}</FieldLabel>
        <Input
          size="lg"
          id="bluedart-pickupPhone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={values.pickupPhone ?? ''}
          onChange={(e) => onField('pickupPhone', e.target.value)}
        />
        <FieldDescription>{copy.pickupPhoneHelp}</FieldDescription>
      </Field>
    </CourierAdvancedFields>
  )
}
