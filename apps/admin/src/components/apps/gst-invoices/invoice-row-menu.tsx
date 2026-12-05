'use client'

import { FileText } from '@commerce/ui/icons'
import { useState } from 'react'
import RowMenu from '@/components/table/row-menu'
import { gstAlreadyInvoicedContent } from '@/data/gst-already-invoiced'
import { useCopy } from '@/hooks/use-copy'
import MakePdfDialog from './make-pdf-dialog'

type InvoiceRowMenuProps = {
  invoiceId: string
  number: string
  /** The PDF was made: the list reads its rows again. */
  onChanged: () => void
}

/**
 * The ⋯ menu on an Invoices list row for an issued invoice recorded with "Already invoiced" and
 * no PDF yet: "Make PDF" (owner, 5 Dec 2026). Other rows have no menu.
 */
export default function InvoiceRowMenu({ invoiceId, number, onChanged }: InvoiceRowMenuProps) {
  // Hooks
  const copy = useCopy(gstAlreadyInvoicedContent)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleMade = () => {
    setOpen(false)
    onChanged()
  }

  // Render logic
  return (
    <>
      <RowMenu items={[{ label: copy.makePdf, icon: FileText, onSelect: () => setOpen(true) }]} />
      <MakePdfDialog
        open={open}
        onOpenChange={setOpen}
        invoiceId={invoiceId}
        number={number}
        onMade={handleMade}
        stopPropagation
      />
    </>
  )
}
