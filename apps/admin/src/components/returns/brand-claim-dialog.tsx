'use client'

import { parseRupees } from '@commerce/money'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import MoneyInput from '@/components/fields/money-input'
import SuggestInput from '@/components/fields/suggest-input'
import FormDialog from '@/components/layout/form-dialog'
import { brandClaimContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { toRupees } from './return-types'
import { useReturnAction } from './use-return-action'

type BrandClaimDialogProps = {
  returnId: string
  /** The brands the shop sells, offered while typing. */
  brands: string[]
  brand: string | null
  /** What was asked for, else what the item cost; null when the cost is not known. */
  askedPaise: number | null
  claimNumber: string | null
  onClose: () => void
  onSaved: () => void
}

/** Note that the shop asked a brand for credit. Koomerce does not write to the brand. */
export default function BrandClaimDialog({
  returnId,
  brands,
  brand: brandNow,
  askedPaise,
  claimNumber,
  onClose,
  onSaved,
}: BrandClaimDialogProps) {
  // Hooks
  const { sendDialog: copy } = useCopy(brandClaimContent)
  const [brand, setBrand] = useState(brandNow ?? '')
  const [amount, setAmount] = useState(askedPaise === null ? '' : toRupees(askedPaise))
  const [number, setNumber] = useState(claimNumber ?? '')
  const { busy, act } = useReturnAction(onSaved)

  // Event handlers
  const handleSubmit = async () => {
    await act(async () => {
      await api.aftercare.sendBrandClaim({
        id: returnId,
        brand: brand.trim(),
        askedPaise: paise ?? 0,
        claimNumber: number.trim() || null,
      })
      return copy.saved
    })
  }

  // Render logic
  const paise = parseRupees(amount)

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.save}
      submitDisabled={!brand.trim() || paise === null || paise < 0}
      busy={busy}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="brand-claim-brand">{copy.brand}</FieldLabel>
          <SuggestInput
            id="brand-claim-brand"
            value={brand}
            onChange={setBrand}
            suggestions={brands}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="brand-claim-amount">{copy.amount}</FieldLabel>
          <MoneyInput id="brand-claim-amount" value={amount} onChange={setAmount} />
          <FieldDescription>{copy.amountHint}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="brand-claim-number">{copy.number}</FieldLabel>
          <Input
            id="brand-claim-number"
            className="font-mono"
            maxLength={100}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
          />
        </Field>
      </div>
    </FormDialog>
  )
}
