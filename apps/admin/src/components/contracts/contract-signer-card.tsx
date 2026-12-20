'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import DataCard from '@/components/layout/data-card'
import { contractFormContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import type { ContractFormValues } from './contract-form-state'
import type { ContractOptions } from './contract-types'

type ContractSignerCardProps = {
  form: ContractFormValues
  contacts: ContractOptions['contacts']
  onChange: (next: Partial<ContractFormValues>) => void
}

const LINK_DAYS = [7, 14, 30, 60] as const

/** Who gets the private link, how it is sent and how long it works. */
export default function ContractSignerCard({ form, contacts, onChange }: ContractSignerCardProps) {
  // Hooks
  const { signer: copy } = useCopy(contractFormContent)

  // Helpers
  const nameOf = (c: ContractOptions['contacts'][number]) => c.name || c.email || copy.pick

  // Render logic
  const picked = contacts.find((c) => c.id === form.signerCustomerId)
  const days = [...new Set([...LINK_DAYS, form.linkDays])].sort((a, b) => a - b)

  return (
    <DataCard title={copy.heading} bodyClassName="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="contract-signer">{copy.contact}</FieldLabel>
        <Select
          value={form.signerCustomerId || null}
          disabled={contacts.length === 0}
          onValueChange={(v) => v && onChange({ signerCustomerId: v })}
        >
          <SelectTrigger id="contract-signer" className="w-full">
            <SelectValue>{picked ? nameOf(picked) : copy.pick}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {contacts.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {nameOf(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {contacts.length === 0 ? <FieldDescription>{copy.noContacts}</FieldDescription> : null}
        {picked?.email ? <FieldDescription>{picked.email}</FieldDescription> : null}
        {picked && !picked.email ? <FieldError>{copy.noEmail}</FieldError> : null}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-2 text-body font-medium text-foreground">{copy.sendBy}</legend>
        {/* Email is the one way today, so it stays ticked. */}
        <Field orientation="horizontal">
          <Checkbox id="contract-by-email" checked disabled />
          <FieldLabel htmlFor="contract-by-email">{copy.email}</FieldLabel>
        </Field>
        <Field orientation="horizontal" className="items-start">
          <Checkbox id="contract-by-whatsapp" checked={false} disabled />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="contract-by-whatsapp">{copy.whatsapp}</FieldLabel>
            <FieldDescription>{copy.whatsappWhy}</FieldDescription>
          </div>
        </Field>
      </fieldset>
      <Field>
        <FieldLabel htmlFor="contract-link-days">{copy.linkFor}</FieldLabel>
        <Select
          value={String(form.linkDays)}
          onValueChange={(v) => v && onChange({ linkDays: Number(v) })}
        >
          <SelectTrigger id="contract-link-days" className="w-full">
            <SelectValue>{copy.days(form.linkDays)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {days.map((d) => (
              <SelectItem key={d} value={String(d)}>
                {copy.days(d)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </DataCard>
  )
}
