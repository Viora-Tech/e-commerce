'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { orderNotesCardContent } from '@/data/order-cards'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type OrderNoteDialogProps = {
  orderId: string
  /** The note as saved; the field starts with it. */
  note: string
  onClose: () => void
  /** Saved: the page reloads the order (the timeline line comes with it). */
  onSaved: () => void
}

/** Matches `ORDER_NOTE_MAX` in core (order/note-edit.ts). */
const MAX_LENGTH = 1000

/** The Notes card's pencil: add, change or clear the order's note. Blank clears it. */
export default function OrderNoteDialog({ orderId, note, onClose, onSaved }: OrderNoteDialogProps) {
  // Hooks
  const copy = useCopy(orderNotesCardContent)
  const [value, setValue] = useState(note)

  // Event handlers
  const handleSubmit = async () => {
    try {
      const result = await api.orders.updateNote({ orderId, note: value })
      if (result.changed) {
        toast.success(copy.saved)
        onSaved()
      }
      onClose()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={copy.dialogTitle}
      description={copy.dialogBody}
      submitLabel={copy.save}
      cancelLabel={copy.cancel}
      dirty={value !== note}
      onSubmit={handleSubmit}
    >
      <Field>
        <FieldLabel htmlFor="order-note">{copy.label}</FieldLabel>
        <Textarea
          id="order-note"
          rows={4}
          maxLength={MAX_LENGTH}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={copy.placeholder}
          autoFocus
        />
      </Field>
    </FormDialog>
  )
}
