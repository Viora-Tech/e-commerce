'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import CourierAdvancedFields from '@/components/apps/shared/courier-advanced-fields'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { dtdcAppContent } from '@/data/dtdc'
import { useCopy } from '@/hooks/use-copy'

type ConnectAdvancedFieldsProps = {
  values: FieldValues
  onField: (key: string, value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The rarely-touched fields: the base URL override and DTDC's service type. Collapsed so the
 *  guided fields above stay the whole story for a merchant who only needs the basics. */
export default function ConnectAdvancedFields({
  values,
  onField,
  open,
  onOpenChange,
}: ConnectAdvancedFieldsProps) {
  // Hooks
  const { connect } = useCopy(dtdcAppContent)

  // Render logic
  const copy = connect.advanced

  return (
    <CourierAdvancedFields
      providerId="dtdc"
      copy={copy}
      baseUrl={values.baseUrl ?? ''}
      onField={onField}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Field>
        <FieldLabel htmlFor="dtdc-serviceType">{copy.serviceTypeLabel}</FieldLabel>
        <Input
          size="lg"
          id="dtdc-serviceType"
          autoComplete="off"
          value={values.serviceType ?? ''}
          onChange={(e) => onField('serviceType', e.target.value)}
        />
        <FieldDescription>{copy.serviceTypeHelp}</FieldDescription>
      </Field>
    </CourierAdvancedFields>
  )
}
