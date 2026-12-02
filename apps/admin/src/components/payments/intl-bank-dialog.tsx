'use client'

import type { IntlBankAccount } from '@commerce/core/manual-rows'
import { MARKET_CURRENCIES } from '@commerce/core/markets'
import { minorDigits } from '@commerce/money'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { intlBankContent } from '@/data/intl-bank'
import { useCopy } from '@/hooks/use-copy'

type IntlBankDialogProps = {
  /** The account being edited; null adds a new one. */
  account: IntlBankAccount | null
  /** Currencies that already have an account (one per currency). */
  taken: readonly string[]
  saving: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Resolves true once saved; `previous` is the currency the account had before the edit. */
  onSave: (account: IntlBankAccount, previous: string | null) => Promise<boolean>
}

type Draft = {
  currency: string
  bankName: string
  accountHolder: string
  accountNumber: string
  routingCode: string
  swift: string
  instructions: string
}

type TextKey = Exclude<keyof Draft, 'currency' | 'instructions'>

/** Two-decimal market currencies: the ones checkout charges in (three-decimal ones pay rupees). */
const CURRENCIES = MARKET_CURRENCIES.filter((c) => minorDigits(c) === 2)

const TEXT_FIELDS: readonly TextKey[] = [
  'bankName',
  'accountHolder',
  'accountNumber',
  'routingCode',
  'swift',
]

const REQUIRED: readonly TextKey[] = ['bankName', 'accountHolder', 'accountNumber']

const draftOf = (a: IntlBankAccount | null, taken: readonly string[]): Draft => ({
  currency: a?.currency ?? CURRENCIES.find((c) => !taken.includes(c)) ?? 'USD',
  bankName: a?.bankName ?? '',
  accountHolder: a?.accountHolder ?? '',
  accountNumber: a?.accountNumber ?? '',
  routingCode: a?.routingCode ?? '',
  swift: a?.swift ?? '',
  instructions: a?.instructions ?? '',
})

/** Blank optional fields are left out rather than saved empty. */
function accountOf(d: Draft): IntlBankAccount {
  const optional = (v: string) => (v.trim() ? v.trim() : undefined)
  return {
    currency: d.currency,
    bankName: d.bankName.trim(),
    accountHolder: d.accountHolder.trim(),
    accountNumber: d.accountNumber.trim(),
    routingCode: optional(d.routingCode),
    swift: optional(d.swift)?.toUpperCase(),
    instructions: optional(d.instructions),
  }
}

/**
 * Add or edit one "Bank transfer abroad" account: its currency and the details the shopper
 * sends money to, exactly as the merchant's bank (or Razorpay's global account) gives them.
 * A dialog, never a side drawer.
 */
export default function IntlBankDialog({
  account,
  taken,
  saving,
  open,
  onOpenChange,
  onSave,
}: IntlBankDialogProps) {
  // Hooks
  const { dialog: copy } = useCopy(intlBankContent)
  const [draft, setDraft] = useState<Draft>(() => draftOf(account, taken))

  // Event handlers
  const handleField = (key: keyof Draft, value: string) => setDraft((d) => ({ ...d, [key]: value }))

  const handleSave = async () => {
    await onSave(accountOf(draft), account?.currency ?? null)
  }

  // Render logic
  const labels: Record<TextKey, { label: string; help?: string }> = {
    bankName: { label: copy.bankName },
    accountHolder: { label: copy.accountHolder },
    accountNumber: { label: copy.accountNumber },
    routingCode: { label: copy.routingCode, help: copy.routingCodeHelp },
    swift: { label: copy.swift },
  }
  const clash = draft.currency !== account?.currency && taken.includes(draft.currency)
  const canSave = !saving && !clash && REQUIRED.every((k) => draft[k].trim() !== '')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent busy={saving}>
        <DialogHeader>
          <DialogTitle>{account ? copy.editTitle(account.currency) : copy.addTitle}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="intl-bank-currency">{copy.currency}</FieldLabel>
            <Select
              value={draft.currency}
              onValueChange={(v) => typeof v === 'string' && handleField('currency', v)}
            >
              <SelectTrigger id="intl-bank-currency" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCIES.map((c) => (
                  <SelectItem
                    key={c}
                    value={c}
                    disabled={c !== account?.currency && taken.includes(c)}
                  >
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>{clash ? copy.taken : copy.currencyHelp}</FieldDescription>
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            {TEXT_FIELDS.map((key) => (
              <Field key={key}>
                <FieldLabel htmlFor={`intl-bank-${key}`}>{labels[key].label}</FieldLabel>
                <Input
                  size="lg"
                  id={`intl-bank-${key}`}
                  value={draft[key]}
                  maxLength={
                    key === 'swift' ? 16 : key === 'bankName' || key === 'accountHolder' ? 120 : 64
                  }
                  onChange={(e) => handleField(key, e.target.value)}
                  autoComplete="off"
                />
                {labels[key].help ? <FieldDescription>{labels[key].help}</FieldDescription> : null}
              </Field>
            ))}
          </div>
          <Field>
            <FieldLabel htmlFor="intl-bank-instructions">{copy.instructions}</FieldLabel>
            <Textarea
              id="intl-bank-instructions"
              value={draft.instructions}
              maxLength={500}
              placeholder={copy.instructionsPlaceholder}
              onChange={(e) => handleField('instructions', e.target.value)}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {copy.cancel}
          </Button>
          <Button loading={saving} onClick={handleSave} disabled={!canSave}>
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
