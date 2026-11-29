'use client'

import { Gift } from '@commerce/ui/icons'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import SettingsLinkRow from '@/components/settings/settings-link-row'
import { giftCardSettingsContent } from '@/data/gift-cards'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type Unit = 'months' | 'years'
type Choice = 'never' | 'expire'

/** The API keeps the expiry in whole months, from 12 to 120. */
const MIN_MONTHS = 12
const MAX_MONTHS = 120

/** Months as the friendliest amount and unit (24 → 2 years, 18 → 18 months). */
function split(months: number): { amount: number; unit: Unit } {
  return months % 12 === 0
    ? { amount: months / 12, unit: 'years' }
    : { amount: months, unit: 'months' }
}

/**
 * Settings → Payments → Payment configuration → "Gift card expiry", where Shopify keeps it: a
 * row with the current rule that opens a dialog (never expire, or expire after N months or
 * years). It applies to cards shoppers buy; cards made by hand take their own date.
 */
export default function GiftCardExpiryRow() {
  // Hooks
  const copy = useCopy(giftCardSettingsContent)
  const { data, setData } = useLoad(() => api.giftCards.settings())
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState<Choice>('never')
  const [amount, setAmount] = useState('1')
  const [unit, setUnit] = useState<Unit>('years')
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleOpen = () => {
    const months = data?.expiryMonths ?? null
    const parts = split(months ?? 12)
    setChoice(months ? 'expire' : 'never')
    setAmount(String(parts.amount))
    setUnit(parts.unit)
    setOpen(true)
  }

  const handleSubmit = async () => {
    setBusy(true)
    try {
      const expiryMonths = choice === 'never' ? null : months
      await api.giftCards.saveSettings({ expiryMonths })
      setData({ expiryMonths })
      toast.success(copy.saved)
      setOpen(false)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const months = Number(amount) * (unit === 'years' ? 12 : 1)
  const valid =
    choice === 'never' || (Number.isInteger(months) && months >= MIN_MONTHS && months <= MAX_MONTHS)
  const current = data?.expiryMonths ?? null
  const value = data
    ? current
      ? copy.after(split(current).amount, split(current).unit)
      : copy.never
    : null

  return (
    <li>
      <SettingsLinkRow
        onClick={handleOpen}
        leading={
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
          >
            <Gift />
          </span>
        }
        title={copy.row}
        value={value}
      />
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={copy.title}
        description={copy.help}
        submitLabel={copy.save}
        cancelLabel={copy.cancel}
        busy={busy}
        submitDisabled={!valid}
        onSubmit={handleSubmit}
      >
        <div className="flex flex-col gap-3">
          <RadioGroup value={choice} onValueChange={(v) => setChoice(v as Choice)}>
            <label htmlFor="gc-expiry-never" className="flex items-center gap-2 text-body">
              <RadioGroupItem id="gc-expiry-never" value="never" />
              {copy.neverOption}
            </label>
            <label htmlFor="gc-expiry-expire" className="flex items-center gap-2 text-body">
              <RadioGroupItem id="gc-expiry-expire" value="expire" />
              {copy.expireOption}
            </label>
          </RadioGroup>
          {choice === 'expire' ? (
            <Field>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor="gc-expiry-amount">{copy.amount}</FieldLabel>
                  <Input
                    id="gc-expiry-amount"
                    type="number"
                    min={1}
                    value={amount}
                    aria-invalid={!valid || undefined}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor="gc-expiry-unit">{copy.unit}</FieldLabel>
                  <Select items={copy.units} value={unit} onValueChange={(v) => setUnit(v as Unit)}>
                    <SelectTrigger id="gc-expiry-unit" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="months">{copy.units.months}</SelectItem>
                      <SelectItem value="years">{copy.units.years}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <FieldDescription>{copy.range}</FieldDescription>
            </Field>
          ) : null}
        </div>
      </FormDialog>
    </li>
  )
}
