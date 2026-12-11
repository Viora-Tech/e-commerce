'use client'

import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { importedMarkPaidContent } from '@/data/order-edit'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type MarkImportedPaidDialogProps = {
  orderId: string
  /** What will be recorded as the manual payment (`importedDuePaise`). */
  duePaise: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}

/**
 * "Mark as paid" on an imported order: says the amount that will be recorded, then records it
 * (`orders.markImportedPaid`). Used by the Imported card and the order page's More actions.
 */
export default function MarkImportedPaidDialog({
  orderId,
  duePaise,
  open,
  onOpenChange,
  onDone,
}: MarkImportedPaidDialogProps) {
  // Hooks
  const copy = useCopy(importedMarkPaidContent)
  const fmt = useFormat()

  // Event handlers
  const handleConfirm = async () => {
    try {
      await api.orders.markImportedPaid({ orderId })
      toast.success(copy.done)
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  // Render logic
  const body = duePaise > 0 ? copy.dialogBody(fmt.money(duePaise)) : copy.dialogBodyNoAmount

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.dialogTitle}
      body={body}
      confirmLabel={copy.confirm}
      cancelLabel={copy.cancel}
      tone="default"
      onConfirm={handleConfirm}
    />
  )
}
