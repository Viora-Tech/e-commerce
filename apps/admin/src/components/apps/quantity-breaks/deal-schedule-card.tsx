'use client'

import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import DateField from '@/components/fields/date-field'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import type { DealForm } from './deal-form'

type DealScheduleCardProps = {
  form: DealForm
  error?: string | undefined
  onChange: (patch: Partial<DealForm>) => void
}

/** When the deal starts and ends; both can be left empty. */
export default function DealScheduleCard({ form, error, onChange }: DealScheduleCardProps) {
  // Hooks
  const { schedule: copy } = useCopy(quantityBreaksContent)

  // Render logic
  return (
    <DataCard title={copy.title} bodyClassName="flex flex-col gap-3">
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="qb-start">{copy.start}</FieldLabel>
          <DateField
            mode="datetime"
            id="qb-start"
            clearable
            value={form.startsAt}
            placeholder={copy.now}
            onChange={(startsAt) => onChange({ startsAt })}
          />
        </Field>
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="qb-end">{copy.end}</FieldLabel>
          <DateField
            mode="datetime"
            id="qb-end"
            clearable
            value={form.endsAt}
            min={form.startsAt || undefined}
            placeholder={copy.never}
            aria-invalid={error ? true : undefined}
            onChange={(endsAt) => onChange({ endsAt })}
          />
          {error ? <FieldError>{error}</FieldError> : null}
        </Field>
      </div>
      <FieldDescription>{copy.tz}</FieldDescription>
    </DataCard>
  )
}
