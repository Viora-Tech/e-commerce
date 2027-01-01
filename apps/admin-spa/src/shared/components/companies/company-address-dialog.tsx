'use client'

import PhoneInput from '@commerce/ui/phone-input'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import AddressFields, { type AddressValue } from '@/components/customers/address-fields'
import FormDialog from '@/components/layout/form-dialog'
import { companyPageContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { CompanyAddress } from './company-types'

type CompanyAddressDialogProps = {
  companyId: string
  kind: 'billingAddress' | 'shippingAddress'
  /** "Billing address" or "Shipping address", for the title. */
  heading: string
  address: CompanyAddress | null
  onClose: () => void
  onSaved: () => void
}

type Draft = { name: string; phone: string; place: AddressValue }

function draftFrom(a: CompanyAddress | null): Draft {
  return {
    name: a?.name ?? '',
    phone: a?.phone ?? '',
    place: {
      line1: a?.line1 ?? '',
      line2: a?.line2 ?? '',
      city: a?.city ?? '',
      stateCode: a?.stateCode ?? '',
      pincode: a?.pincode ?? '',
    },
  }
}

/** Add, change or remove the company's billing or shipping address. Mounted while open. */
export default function CompanyAddressDialog({
  companyId,
  kind,
  heading,
  address,
  onClose,
  onSaved,
}: CompanyAddressDialogProps) {
  // Hooks
  const { address: copy } = useCopy(companyPageContent)
  const [draft, setDraft] = useState<Draft>(() => draftFrom(address))
  const [saving, setSaving] = useState(false)

  // Helpers
  const save = async (value: CompanyAddress | null) => {
    setSaving(true)
    try {
      await api.companies.update({ id: companyId, [kind]: value })
      toast.success(copy.saved)
      onSaved()
      onClose()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Event handlers
  const handleSubmit = async () => {
    const p = draft.place
    if (!draft.name.trim() || !p.line1.trim() || !p.city.trim() || !p.stateCode || !p.pincode) {
      toast.error(copy.required)
      return
    }
    await save({
      name: draft.name.trim(),
      line1: p.line1.trim(),
      line2: p.line2.trim() || null,
      city: p.city.trim(),
      stateCode: p.stateCode,
      pincode: p.pincode.trim(),
      country: 'IN',
      phone: draft.phone.trim() || null,
    })
  }

  // Render logic
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftFrom(address))

  return (
    <FormDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={address ? copy.editTitle(heading) : copy.addTitle(heading)}
      submitLabel={copy.save}
      cancelLabel={copy.cancel}
      busy={saving}
      dirty={dirty}
      size="wide"
      onSubmit={handleSubmit}
      secondaryAction={
        address ? (
          <Button variant="ghost" disabled={saving} onClick={() => save(null)}>
            {copy.remove}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`company-${kind}-name`}>{copy.name}</FieldLabel>
            <Input
              id={`company-${kind}-name`}
              autoComplete="name"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`company-${kind}-phone`}>{copy.phone}</FieldLabel>
            <PhoneInput
              id={`company-${kind}-phone`}
              value={draft.phone}
              onChange={(phone) => setDraft({ ...draft, phone })}
              autoComplete="tel"
            />
          </Field>
        </div>
        <AddressFields
          idPrefix={`company-${kind}`}
          value={draft.place}
          onChange={(place) => setDraft({ ...draft, place })}
        />
      </div>
    </FormDialog>
  )
}
