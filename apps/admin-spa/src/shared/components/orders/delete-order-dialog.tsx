'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { ordersContent } from '@/data/orders'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type DeleteOrderDialogProps = {
  /** The order to delete; null keeps the dialog closed. */
  order: { id: string; number: number } | null
  onClose: () => void
  /** Called once the order is gone (the page leaves for the list, the list reloads). */
  onDeleted: () => void
  /** For the dialog opened from a clickable list row. */
  stopPropagation?: boolean
}

/**
 * "Delete order" (owner, 12 Dec 2026): says it cannot be undone and lists what goes; the red
 * Delete button stays off until the order number is typed. The server checks everything again.
 */
export default function DeleteOrderDialog({
  order,
  onClose,
  onDeleted,
  stopPropagation = false,
}: DeleteOrderDialogProps) {
  // Hooks
  const { deleteOrder: copy } = useCopy(ordersContent)
  const [typed, setTyped] = useState('')

  // Event handlers
  const handleOpenChange = (open: boolean) => {
    if (open) return
    setTyped('')
    onClose()
  }

  const handleConfirm = async () => {
    if (!order) return
    try {
      await api.orders.deleteOrder({ id: order.id, confirmNumber: order.number })
      toast.success(copy.done(order.number))
      setTyped('')
      onDeleted()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  const number = order?.number ?? 0
  const matches = typed.trim().replace(/^#/, '') === String(number)

  return (
    <ConfirmDialog
      tone="destructive"
      open={order !== null}
      onOpenChange={handleOpenChange}
      title={copy.title(number)}
      body={copy.body}
      confirmLabel={copy.confirm}
      confirmDisabled={!matches}
      stopPropagation={stopPropagation}
      onConfirm={handleConfirm}
    >
      <div className="flex flex-col gap-3 text-body">
        <div className="flex flex-col gap-1">
          <p className="font-medium">{copy.goesHeading}</p>
          <ul className="text-muted-foreground list-disc space-y-0.5 pl-5">
            {copy.goes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <p className="text-muted-foreground">{copy.stock}</p>
        <p className="text-muted-foreground">{copy.gst}</p>
        <Field>
          <FieldLabel htmlFor="delete-order-number">{copy.typeLabel(number)}</FieldLabel>
          <Input
            id="delete-order-number"
            inputMode="numeric"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
      </div>
    </ConfirmDialog>
  )
}
