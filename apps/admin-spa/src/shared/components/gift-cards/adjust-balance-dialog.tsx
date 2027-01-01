'use client'

import { Field, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import MoneyInput from '@/components/fields/money-input'
import FormDialog from '@/components/layout/form-dialog'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatPaise } from '@/lib/money'

type AdjustBalanceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: { id: string; balancePaise: number }
  onChanged: () => Promise<void>
}

/** Add or remove money from a card, with a reason kept on its timeline (More actions). */
export default function AdjustBalanceDialog({
  open,
  onOpenChange,
  card,
  onChanged,
}: AdjustBalanceDialogProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent.adjust)
  const [direction, setDirection] = useState<'add' | 'remove'>('add')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setDirection('add')
    setAmount('')
    setNote('')
  }, [open])

  // Event handlers
  const handleSubmit = async () => {
    setBusy(true)
    try {
      await api.giftCards.adjust({ id: card.id, amountPaise: delta, note: note.trim() })
      toast.success(copy.saved)
      onOpenChange(false)
      await onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const paise = Math.round(Number(amount) * 100)
  const valid = Number.isFinite(paise) && paise > 0
  const delta = direction === 'add' ? paise : -paise
  const next = card.balancePaise + (valid ? delta : 0)
  const canSave = valid && note.trim().length > 0 && next >= 0

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.save}
      cancelLabel={copy.cancel}
      busy={busy}
      submitDisabled={!canSave}
      onSubmit={handleSubmit}
    >
      <FieldGroup>
        <ToggleGroup
          variant="segmented"
          value={[direction]}
          onValueChange={(v) => v[0] && setDirection(v[0] as 'add' | 'remove')}
        >
          <ToggleGroupItem value="add">{copy.add}</ToggleGroupItem>
          <ToggleGroupItem value="remove">{copy.remove}</ToggleGroupItem>
        </ToggleGroup>
        <Field>
          <FieldLabel htmlFor="gc-adjust-amount">{copy.amount}</FieldLabel>
          <MoneyInput id="gc-adjust-amount" value={amount} onChange={setAmount} />
          <p className="text-caption text-muted-foreground tabular-nums">
            {copy.newBalance(formatPaise(Math.max(0, next)))}
          </p>
        </Field>
        <Field>
          <FieldLabel htmlFor="gc-adjust-note">{copy.note}</FieldLabel>
          <Input
            id="gc-adjust-note"
            value={note}
            maxLength={500}
            placeholder={copy.notePlaceholder}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </FieldGroup>
    </FormDialog>
  )
}
