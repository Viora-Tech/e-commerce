'use client'

import type { CheckoutFields, FieldRequirement } from '@commerce/core/checkout-settings'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import { checkoutBrandingContent, checkoutPageContent } from '@/data/checkout-settings'
import { useCopy } from '@/hooks/use-copy'

type CheckoutInfoRowsProps = {
  fields: CheckoutFields
  /** The "Company name and GSTIN" box for business buyers. */
  gstin: boolean
  onChange: (fields: CheckoutFields) => void
  onGstin: (on: boolean) => void
}

const REQUIREMENTS: readonly FieldRequirement[] = ['hidden', 'optional', 'required']

const requirementOf = (v: unknown): FieldRequirement =>
  v === 'optional' || v === 'required' ? v : 'hidden'

/**
 * Settings → Checkout → "Customer information", as Shopify lays it out: one row per checkout
 * field with its rule in a select on the right (name format, company name, address line 2),
 * plus our GSTIN box. The same `fields` and `gstin` the Form fields detail edits.
 */
export default function CheckoutInfoRows({
  fields,
  gstin,
  onChange,
  onGstin,
}: CheckoutInfoRowsProps) {
  // Hooks
  const { info: copy } = useCopy(checkoutPageContent)
  const { shown } = useCopy(checkoutBrandingContent)

  // Render logic
  const requirementSelect = (id: string, label: string, value: FieldRequirement) => (
    <Select
      items={copy.requirement}
      value={value}
      onValueChange={(v) => onChange({ ...fields, [id]: requirementOf(v) })}
    >
      <SelectTrigger id={`checkout-info-${id}`} aria-label={label} className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {REQUIREMENTS.map((r) => (
          <SelectItem key={r} value={r}>
            {copy.requirement[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <>
      <InfoRow label={copy.name} htmlFor="checkout-info-name">
        <Select
          items={copy.nameOptions}
          value={fields.name}
          onValueChange={(v) => onChange({ ...fields, name: v === 'split' ? 'split' : 'full' })}
        >
          <SelectTrigger id="checkout-info-name" aria-label={copy.name} className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="full">{copy.nameOptions.full}</SelectItem>
            <SelectItem value="split">{copy.nameOptions.split}</SelectItem>
          </SelectContent>
        </Select>
      </InfoRow>
      <InfoRow label={copy.company} htmlFor="checkout-info-company">
        {requirementSelect('company', copy.company, fields.company)}
      </InfoRow>
      <InfoRow label={shown.gstin} hint={shown.gstinHint} htmlFor="checkout-info-gstin">
        <Switch id="checkout-info-gstin" checked={gstin} onCheckedChange={onGstin} />
      </InfoRow>
      <InfoRow label={copy.line2} htmlFor="checkout-info-line2">
        {requirementSelect('line2', copy.line2, fields.line2)}
      </InfoRow>
    </>
  )
}

type InfoRowProps = {
  label: string
  hint?: string
  htmlFor: string
  children: ReactNode
}

/** One field's row: its name (and a quiet line) on the left, its control on the right. */
function InfoRow({ label, hint, htmlFor, children }: InfoRowProps) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={htmlFor} className="text-body text-ink-strong">
          {label}
        </label>
        {hint ? <span className="text-caption text-muted-foreground">{hint}</span> : null}
      </span>
      {children}
    </li>
  )
}
