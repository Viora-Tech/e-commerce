'use client'

import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { checkoutDraftEditContent } from '@/data/checkout-draft-edit'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'
import { takeOverRefusal } from './checkout-draft-take-over'

type CheckoutDraftEditDialogProps = {
  /** The shopper's unpaid checkout draft. */
  draftId: string
  /** Opened by "Edit" in the page's More actions. */
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * "Edit" on a shopper's unpaid checkout: a confirm popup first (the shopper's link stops and
 * they will need the new one), then the API takes it over as a staff draft and the page
 * reloads into the normal draft form.
 */
export default function CheckoutDraftEditDialog({
  draftId,
  open,
  onOpenChange,
}: CheckoutDraftEditDialogProps) {
  // Hooks
  const copy = useCopy(checkoutDraftEditContent)
  const router = useRouter()

  // Event handlers
  const handleConfirm = async () => {
    try {
      await api.orders.takeOverCheckoutDraft({ id: draftId })
      toast.success(copy.done)
      onOpenChange(false)
      // The page reads the draft again: a staff draft now, so it opens in the draft form.
      router.refresh()
    } catch (err) {
      const reason = takeOverRefusal(err)
      toast.error(reason ? copy.refused[reason] : copy.failed)
      throw err
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.confirmTitle}
      body={copy.confirmBody}
      confirmLabel={copy.confirm}
      cancelLabel={copy.cancel}
      tone="default"
      onConfirm={handleConfirm}
    />
  )
}
