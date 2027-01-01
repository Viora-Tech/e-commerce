'use client'

import { CONTRACT_TEMPLATES, fillContractText, isExampleText } from '@commerce/core/contracts'
import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import { contractFormContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { type ContractFormValues, OWN_TEXT, templateName } from './contract-form-state'
import ContractText from './contract-text'
import ContractTextDialog from './contract-text-dialog'
import type { ContractOptions } from './contract-types'

type ContractTextCardProps = {
  form: ContractFormValues
  options: ContractOptions
  onChange: (next: Partial<ContractFormValues>) => void
}

/** The template, the contract's name and its text with the blanks already filled in. */
export default function ContractTextCard({ form, options, onChange }: ContractTextCardProps) {
  // Hooks
  const { text: copy } = useCopy(contractFormContent)
  const [editing, setEditing] = useState(false)
  // A template picked over text that was changed by hand: ask first.
  const [replacing, setReplacing] = useState<string | null>(null)

  // Helpers
  const builtIn = (key: string) => CONTRACT_TEMPLATES.find((t) => t.key === key)
  const apply = (value: string) => {
    const template = builtIn(value)
    const earlier = options.earlierTexts.find((t) => t.id === value)
    if (template) {
      // A name still made from a template follows the next one; a typed name stays.
      const made = CONTRACT_TEMPLATES.some((t) => templateName(t.name, form.startsOn) === form.name)
      const named = template.key !== 'blank' && (made || !form.name.trim())
      onChange({
        templateKey: template.key,
        body: template.body,
        ...(named ? { name: templateName(template.name, form.startsOn) } : {}),
      })
    } else if (earlier) onChange({ templateKey: OWN_TEXT, body: earlier.body })
  }

  // Event handlers
  const handleTemplate = (value: string | null) => {
    if (!value || value === form.templateKey) return
    const untouched =
      !form.body.trim() ||
      isExampleText(form.body) ||
      options.earlierTexts.some((t) => t.body === form.body)
    if (untouched) apply(value)
    else setReplacing(value)
  }

  const handleReplace = () => {
    if (replacing) apply(replacing)
    setReplacing(null)
  }

  const handleText = (body: string) => {
    onChange({ body })
    setEditing(false)
  }

  // Render logic
  const known = builtIn(form.templateKey)
  const filled = fillContractText(form.body, {
    company: options.company.name,
    store: options.storeName,
    paymentTerms: form.paymentTerms,
    startsOn: form.startsOn,
    endsOn: form.endsOn || null,
  })

  return (
    <DataCard
      title={copy.heading}
      bodyClassName="flex flex-col gap-4"
      action={
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" />
          {copy.edit}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="contract-template">{copy.template}</FieldLabel>
          <Select value={known ? form.templateKey : OWN_TEXT} onValueChange={handleTemplate}>
            <SelectTrigger id="contract-template" className="w-full">
              <SelectValue>{known ? copy.templates[known.key] : copy.custom}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {CONTRACT_TEMPLATES.map((t) => (
                <SelectItem key={t.key} value={t.key}>
                  {copy.templates[t.key]}
                </SelectItem>
              ))}
              {options.earlierTexts.length > 0 ? (
                <SelectGroup>
                  <SelectLabel>{copy.earlier}</SelectLabel>
                  {options.earlierTexts.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="contract-name">{copy.name}</FieldLabel>
          <Input
            id="contract-name"
            value={form.name}
            maxLength={120}
            placeholder={copy.namePlaceholder}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
      </div>
      <div className="max-h-96 overflow-y-auto rounded-lg border border-border bg-background p-4">
        {filled.trim() ? (
          <ContractText text={filled} />
        ) : (
          <p className="text-body text-muted-foreground">{copy.empty}</p>
        )}
      </div>
      <FieldDescription>
        {copy.hint}
        {isExampleText(form.body) ? ` ${copy.example}` : ''}
      </FieldDescription>
      {editing ? (
        <ContractTextDialog
          body={form.body}
          onSave={handleText}
          onClose={() => setEditing(false)}
        />
      ) : null}
      <ConfirmDialog
        tone="default"
        open={replacing !== null}
        onOpenChange={(open) => !open && setReplacing(null)}
        title={copy.replaceTitle}
        body={copy.replaceBody}
        confirmLabel={copy.replace}
        cancelLabel={copy.cancel}
        onConfirm={handleReplace}
      />
    </DataCard>
  )
}
