'use client'

import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import type { DealErrors, DealForm } from './deal-form'

type DealDetailsCardProps = {
  form: DealForm
  errors: DealErrors
  onChange: (patch: Partial<DealForm>) => void
}

/** The deal's two names: the merchant's own, and the one shoppers see beside the saving. */
export default function DealDetailsCard({ form, errors, onChange }: DealDetailsCardProps) {
  // Hooks
  const { deal: copy } = useCopy(quantityBreaksContent)

  // Render logic
  const fields = [
    {
      key: 'name',
      label: copy.name,
      help: copy.nameHelp,
      placeholder: copy.namePlaceholder,
      max: 80,
    },
    {
      key: 'title',
      label: copy.cartName,
      help: copy.cartNameHelp,
      placeholder: copy.cartNamePlaceholder,
      max: 60,
    },
  ] as const
  return (
    <DataCard title={copy.nameCard} bodyClassName="flex flex-col gap-4">
      {fields.map(({ key, label, help, placeholder, max }) => (
        <Field key={key} data-invalid={errors[key] ? true : undefined}>
          <FieldLabel htmlFor={`qb-${key}`}>{label}</FieldLabel>
          <Input
            id={`qb-${key}`}
            value={form[key]}
            maxLength={max}
            placeholder={placeholder}
            aria-invalid={errors[key] ? true : undefined}
            onChange={(e) => onChange({ [key]: e.target.value })}
          />
          {errors[key] ? (
            <FieldError>{errors[key]}</FieldError>
          ) : (
            <FieldDescription>{help}</FieldDescription>
          )}
        </Field>
      ))}
    </DataCard>
  )
}
