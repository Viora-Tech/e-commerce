'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type UsageLimitDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: { id: string; usageLimit: number | null }
  onChanged: () => Promise<void>
}

type Choice = 'none' | 'set'

/** The API's ceiling for a usage limit (#993). */
const MAX = 100000

/** How many checkouts may spend the card (#993), from More actions; no limit by default. */
export default function UsageLimitDialog({
  open,
  onOpenChange,
  card,
  onChanged,
}: UsageLimitDialogProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent)
  const [choice, setChoice] = useState<Choice>('none')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setChoice(card.usageLimit ? 'set' : 'none')
    setValue(card.usageLimit ? String(card.usageLimit) : '')
  }, [open, card.usageLimit])

  // Event handlers
  const handleSubmit = async () => {
    setBusy(true)
    try {
      await api.giftCards.update({ id: card.id, usageLimit: choice === 'set' ? limit : null })
      toast.success(copy.usage.saved)
      onOpenChange(false)
      await onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const limit = Number(value)
  const valid = choice === 'none' || (Number.isInteger(limit) && limit >= 1 && limit <= MAX)

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.usage.title}
      submitLabel={copy.usage.save}
      cancelLabel={copy.usage.cancel}
      busy={busy}
      submitDisabled={!valid}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        <RadioGroup value={choice} onValueChange={(v) => setChoice(v as Choice)}>
          <label htmlFor="gc-usage-none" className="flex items-center gap-2 text-body">
            <RadioGroupItem id="gc-usage-none" value="none" />
            {copy.usage.none}
          </label>
          <label htmlFor="gc-usage-set" className="flex items-center gap-2 text-body">
            <RadioGroupItem id="gc-usage-set" value="set" />
            {copy.usage.set}
          </label>
        </RadioGroup>
        {choice === 'set' ? (
          <Field>
            <FieldLabel htmlFor="gc-usage-limit">{copy.usage.label}</FieldLabel>
            <Input
              id="gc-usage-limit"
              type="number"
              min={1}
              max={MAX}
              value={value}
              className="w-40"
              onChange={(e) => setValue(e.target.value)}
            />
            <FieldDescription>{copy.usage.help}</FieldDescription>
          </Field>
        ) : null}
      </div>
    </FormDialog>
  )
}
