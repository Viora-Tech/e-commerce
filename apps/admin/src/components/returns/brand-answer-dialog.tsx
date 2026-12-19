'use client'

import { BRAND_CREDIT_METHODS, type BrandCreditMethod } from '@commerce/core/returns'
import { parseRupees } from '@commerce/money'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import MoneyInput from '@/components/fields/money-input'
import OptionSelect from '@/components/landed-cost/option-select'
import ChoiceCard from '@/components/layout/choice-card'
import FormDialog from '@/components/layout/form-dialog'
import { brandClaimContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { toRupees } from './return-types'
import { useReturnAction } from './use-return-action'

type BrandAnswerDialogProps = {
  returnId: string
  askedPaise: number
  creditPaise: number | null
  creditMethod: BrandCreditMethod | null
  claimNumber: string | null
  onClose: () => void
  onSaved: () => void
}

/** The brand answered: the credit it gives and how, or why it said no. */
export default function BrandAnswerDialog({
  returnId,
  askedPaise,
  creditPaise,
  creditMethod,
  claimNumber,
  onClose,
  onSaved,
}: BrandAnswerDialogProps) {
  // Hooks
  const content = useCopy(brandClaimContent)
  const [yes, setYes] = useState(true)
  const [credit, setCredit] = useState(toRupees(creditPaise ?? askedPaise))
  const [method, setMethod] = useState<BrandCreditMethod>(creditMethod ?? 'next_purchase_order')
  const [number, setNumber] = useState(claimNumber ?? '')
  const [reason, setReason] = useState('')
  const { busy, act } = useReturnAction(onSaved)

  // Event handlers
  const handleSubmit = async () => {
    await act(async () => {
      await api.aftercare.answerBrandClaim({
        id: returnId,
        approved: yes,
        claimNumber: number.trim() || null,
        ...(yes ? { creditPaise: paise ?? 0, creditMethod: method } : { reason: reason.trim() }),
      })
      return content.sendDialog.saved
    })
  }

  // Render logic
  const copy = content.answerDialog
  const paise = parseRupees(credit)

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={copy.title}
      submitLabel={content.sendDialog.save}
      submitDisabled={yes ? paise === null || paise < 0 : !reason.trim()}
      busy={busy}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <ChoiceCard
            layout="row"
            showCheck
            label={copy.yes}
            selected={yes}
            onSelect={() => setYes(true)}
          />
          <ChoiceCard
            layout="row"
            showCheck
            label={copy.no}
            selected={!yes}
            onSelect={() => setYes(false)}
          />
        </div>
        {yes ? (
          <>
            <Field>
              <FieldLabel htmlFor="brand-credit">{copy.credit}</FieldLabel>
              <MoneyInput id="brand-credit" value={credit} onChange={setCredit} />
            </Field>
            <Field>
              <FieldLabel htmlFor="brand-credit-method">{content.how}</FieldLabel>
              <OptionSelect<BrandCreditMethod>
                id="brand-credit-method"
                options={BRAND_CREDIT_METHODS}
                labels={content.methods}
                value={method}
                onChange={setMethod}
              />
            </Field>
          </>
        ) : (
          <Field>
            <FieldLabel htmlFor="brand-reason">{copy.why}</FieldLabel>
            <Textarea
              id="brand-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="brand-answer-number">{content.claimNumber}</FieldLabel>
          <Input
            id="brand-answer-number"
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
