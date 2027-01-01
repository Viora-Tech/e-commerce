'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { serialsContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type RemoveSerialsDialogProps = {
  ids: string[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onRemoved: () => void
}

/** Asks before removing serials (a lost or damaged unit), and says the stock does not change. */
export default function RemoveSerialsDialog({
  ids,
  open,
  onOpenChange,
  onRemoved,
}: RemoveSerialsDialogProps) {
  // Hooks
  const { remove: copy } = useCopy(serialsContent)
  const [reason, setReason] = useState('')

  // Event handlers
  const handleConfirm = async () => {
    try {
      const r = await api.serials.writeOff({ ids, reason: reason.trim() || undefined })
      if (r.writtenOff > 0) toast.success(copy.done(r.writtenOff))
      if (r.refused.length > 0) toast.warning(copy.skipped(r.refused.length))
      onRemoved()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title(ids.length)}
      body={copy.body}
      confirmLabel={copy.action}
      tone="destructive"
      onConfirm={handleConfirm}
    >
      <Field>
        <FieldLabel htmlFor="remove-serials-reason">{copy.reason}</FieldLabel>
        <Input
          id="remove-serials-reason"
          value={reason}
          placeholder={copy.reasonPlaceholder}
          maxLength={200}
          autoComplete="off"
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </ConfirmDialog>
  )
}
