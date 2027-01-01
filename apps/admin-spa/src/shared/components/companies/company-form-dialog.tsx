'use client'

import { validateGstin } from '@commerce/core/gstin'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { companyFormContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type CompanyFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The company being edited; left out adds a new one. */
  company?: { id: string; name: string; gstin: string | null } | undefined
  /** After a save, with the saved company's id. */
  onSaved: (id: string) => void
}

/** The `validateGstin` reason a typed GSTIN fails on; null when blank or valid. */
function gstinReason(value: string): 'shape' | 'state' | 'checksum' | null {
  if (value.trim() === '') return null
  const check = validateGstin(value)
  return check.ok ? null : ((check.reason as 'shape' | 'state' | 'checksum') ?? 'shape')
}

/** Add a company, or change its name and GSTIN. Mounted while open. */
export default function CompanyFormDialog({
  open,
  onOpenChange,
  company,
  onSaved,
}: CompanyFormDialogProps) {
  // Hooks
  const copy = useCopy(companyFormContent)
  const [name, setName] = useState(company?.name ?? '')
  const [gstin, setGstin] = useState(company?.gstin ?? '')
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSubmit = async () => {
    setTried(true)
    if (!name.trim() || gstinReason(gstin)) return
    setSaving(true)
    try {
      const body = { name: name.trim(), gstin: gstin.trim().toUpperCase() || null }
      const saved = company
        ? await api.companies.update({ id: company.id, ...body })
        : await api.companies.create(body)
      if (!saved) throw new Error('not saved')
      toast.success(company ? copy.saved : copy.created)
      onSaved(saved.id)
      onOpenChange(false)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const reason = gstinReason(gstin)
  const nameMissing = tried && !name.trim()
  const dirty = name !== (company?.name ?? '') || gstin !== (company?.gstin ?? '')

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={company ? copy.editTitle : copy.addTitle}
      submitLabel={copy.save}
      cancelLabel={copy.cancel}
      busy={saving}
      dirty={dirty}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        <Field data-invalid={nameMissing ? true : undefined}>
          <FieldLabel htmlFor="company-name">{copy.name}</FieldLabel>
          <Input
            id="company-name"
            value={name}
            maxLength={160}
            autoComplete="organization"
            placeholder={copy.namePlaceholder}
            aria-invalid={nameMissing ? true : undefined}
            onChange={(e) => setName(e.target.value)}
          />
          {nameMissing ? <FieldError>{copy.nameRequired}</FieldError> : null}
        </Field>
        <Field data-invalid={reason ? true : undefined}>
          <FieldLabel htmlFor="company-gstin">{copy.gstin}</FieldLabel>
          <Input
            id="company-gstin"
            value={gstin}
            maxLength={15}
            autoComplete="off"
            spellCheck={false}
            className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
            placeholder={copy.gstinPlaceholder}
            aria-invalid={reason ? true : undefined}
            onChange={(e) => setGstin(e.target.value.toUpperCase())}
          />
          {reason ? (
            <FieldError>{copy.gstinErrors[reason]}</FieldError>
          ) : (
            <FieldDescription>{copy.gstinHint}</FieldDescription>
          )}
        </Field>
      </div>
    </FormDialog>
  )
}
