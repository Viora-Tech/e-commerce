'use client'

import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { orderReplacementContent } from '@/data/order-replacement'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import ReplacementDialog from './replacement-dialog'
import { replacementNumber } from './replacement-lines'
import type { useOrderReplacement } from './use-order-replacement'

type ReplacementDialogsProps = {
  orderId: string
  replacement: ReturnType<typeof useOrderReplacement>
  onDone: () => void
}

/** The order page's two replacement popups: mark or edit the link, and remove it. */
export default function ReplacementDialogs({
  orderId,
  replacement: { view, dialog, close },
  onDone,
}: ReplacementDialogsProps) {
  // Hooks
  const { remove: copy } = useCopy(orderReplacementContent)

  // Event handlers
  const handleRemove = async () => {
    if (!view) return
    try {
      await api.orders.removeReplacement({ orderId: view.link.orderId })
      toast.success(copy.done)
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  return (
    <>
      {dialog === 'details' ? (
        <ReplacementDialog orderId={orderId} view={view} onClose={close} onDone={onDone} />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={dialog === 'remove'}
        onOpenChange={(open) => !open && close()}
        title={copy.title}
        body={copy.body(
          replacementNumber(view, view?.link.orderId),
          replacementNumber(view, view?.link.replacesOrderId),
        )}
        confirmLabel={copy.confirm}
        cancelLabel={copy.cancel}
        onConfirm={handleRemove}
      />
    </>
  )
}
