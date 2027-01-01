'use client'

import { Copy, Download, Printer, ReceiptIcon, Send } from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { purchaseOrderFormContent } from '@/data/inventory'
import { soldOrdersCostContent } from '@/data/purchasing'
import { useCopy } from '@/hooks/use-copy'

type PoMoreMenuProps = {
  busy: boolean
  onPrint: () => void
  onDownload: () => void
  onEmail: () => void
  /** A new draft with the same supplier and lines (#1060). */
  onDuplicate: () => void
  /** "Use this cost on sold orders"; left out while the order has no cost to give (draft). */
  onUseCost?: (() => void) | undefined
}

/** The "…" menu on a saved purchase order: print, download or email its PDF, duplicate it,
 * or give its cost to sold orders. */
export default function PoMoreMenu({
  busy,
  onPrint,
  onDownload,
  onEmail,
  onDuplicate,
  onUseCost,
}: PoMoreMenuProps) {
  // Hooks
  const copy = useCopy(purchaseOrderFormContent)
  const costCopy = useCopy(soldOrdersCostContent)

  return (
    <ActionMenu
      label={copy.more}
      variant="outline"
      size="md"
      disabled={busy}
      items={[
        { label: copy.print, icon: Printer, onSelect: onPrint },
        { label: copy.download, icon: Download, onSelect: onDownload },
        { label: copy.emailSupplier, icon: Send, onSelect: onEmail },
        { label: copy.duplicate, icon: Copy, onSelect: onDuplicate },
        {
          label: costCopy.menu,
          icon: ReceiptIcon,
          onSelect: onUseCost,
          hidden: !onUseCost,
          separatorBefore: true,
        },
      ]}
    />
  )
}
