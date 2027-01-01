'use client'

import { CONTRACT_PAYMENT_TERMS } from '@commerce/core/contracts'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import DateField from '@/components/fields/date-field'
import DataCard from '@/components/layout/data-card'
import { contractFormContent, contractsContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import type { ContractFormValues } from './contract-form-state'
import { termsLabel } from './contract-labels'
import type { ContractOptions } from './contract-types'

type ContractPricesCardProps = {
  form: ContractFormValues
  options: ContractOptions
  onChange: (next: Partial<ContractFormValues>) => void
}

/** A select cannot hold an empty value; this stands for "No price list". */
const NONE = '__none__'

/** The price list, the payment terms, and the days the contract starts and ends. */
export default function ContractPricesCard({ form, options, onChange }: ContractPricesCardProps) {
  // Hooks
  const { prices: copy, problems } = useCopy(contractFormContent)
  const shared = useCopy(contractsContent)

  // Event handlers
  const handleTerms = (value: string | null) => {
    const picked = CONTRACT_PAYMENT_TERMS.find((t) => t === value)
    if (picked) onChange({ paymentTerms: picked })
  }

  // Render logic
  const list = options.priceLists.find((l) => l.id === form.catalogId)
  const badDates = form.endsOn !== '' && form.endsOn < form.startsOn

  return (
    <DataCard title={copy.heading} bodyClassName="grid gap-4 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor="contract-prices">{copy.list}</FieldLabel>
        <Select
          value={form.catalogId || NONE}
          onValueChange={(v) => v && onChange({ catalogId: v === NONE ? '' : v })}
        >
          <SelectTrigger id="contract-prices" className="w-full">
            <SelectValue>{list?.name ?? copy.none}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{copy.none}</SelectItem>
            {options.priceLists.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>
          {options.priceLists.length > 0 ? copy.listHint : copy.noLists}
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="contract-terms">{copy.terms}</FieldLabel>
        <Select value={form.paymentTerms} onValueChange={handleTerms}>
          <SelectTrigger id="contract-terms" className="w-full">
            <SelectValue>{termsLabel(shared.terms, form.paymentTerms, shared.notSet)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {CONTRACT_PAYMENT_TERMS.map((t) => (
              <SelectItem key={t} value={t}>
                {shared.terms[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>{copy.termsHint}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="contract-starts">{copy.starts}</FieldLabel>
        <DateField
          id="contract-starts"
          value={form.startsOn}
          onChange={(startsOn) => onChange({ startsOn })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="contract-ends">{copy.ends}</FieldLabel>
        <DateField
          id="contract-ends"
          value={form.endsOn}
          min={form.startsOn}
          placeholder={copy.noEnd}
          clearable
          onChange={(endsOn) => onChange({ endsOn })}
        />
        {badDates ? <FieldError>{problems.dates}</FieldError> : null}
      </Field>
    </DataCard>
  )
}
