'use client'

import { InfoIcon } from '@commerce/ui/icons'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DateField from '@/components/fields/date-field'
import FormDialog from '@/components/layout/form-dialog'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type EditExpiryDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: { id: string; expiresOn: string | null; today: string }
  onChanged: () => Promise<void>
}

type Choice = 'never' | 'set'

/** Shopify's "Edit expiration date": a notice, then no expiry or a date. */
export default function EditExpiryDialog({
  open,
  onOpenChange,
  card,
  onChanged,
}: EditExpiryDialogProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent)
  const [choice, setChoice] = useState<Choice>('never')
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setChoice(card.expiresOn ? 'set' : 'never')
    setDay(card.expiresOn ?? '')
  }, [open, card.expiresOn])

  // Event handlers
  const handleSubmit = async () => {
    setBusy(true)
    try {
      await api.giftCards.update({ id: card.id, expiresOn: choice === 'set' ? day : null })
      toast.success(copy.expiry.saved)
      onOpenChange(false)
      await onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const next = choice === 'set' ? day : null
  const canSave = (choice === 'never' || day >= card.today) && next !== card.expiresOn

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.expiry.title}
      submitLabel={copy.expiry.done}
      cancelLabel={copy.expiry.cancel}
      busy={busy}
      submitDisabled={!canSave}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        <p className="flex gap-2 rounded-lg bg-info-soft p-3 text-body text-info">
          <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {copy.expiry.notice}
        </p>
        <RadioGroup value={choice} onValueChange={(v) => setChoice(v as Choice)}>
          <label htmlFor="gc-expiry-never" className="flex items-center gap-2 text-body">
            <RadioGroupItem id="gc-expiry-never" value="never" />
            {copy.expiry.never}
          </label>
          <label htmlFor="gc-expiry-set" className="flex items-center gap-2 text-body">
            <RadioGroupItem id="gc-expiry-set" value="set" />
            {copy.expiry.set}
          </label>
        </RadioGroup>
        {choice === 'set' ? (
          <DateField
            aria-label={copy.expiry.set}
            min={card.today}
            value={day}
            onChange={setDay}
            className="w-56"
          />
        ) : null}
      </div>
    </FormDialog>
  )
}
