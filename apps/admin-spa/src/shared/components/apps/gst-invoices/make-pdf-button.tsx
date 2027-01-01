'use client'

import { FileText } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { gstAlreadyInvoicedContent } from '@/data/gst-already-invoiced'
import { useCopy } from '@/hooks/use-copy'
import MakePdfDialog from './make-pdf-dialog'

type MakePdfButtonProps = {
  /** The issued invoice recorded with "Already invoiced", still without a PDF. */
  invoiceId: string
  number: string
  /** `link`: the order card's inline text link; `button`: the invoice page's header. */
  look: 'link' | 'button'
  disabled?: boolean
  /** The PDF was made: the caller reads the invoice again. */
  onMade: () => void
}

/** "Make PDF" (owner, 5 Dec 2026) on the invoice page and the order card; opens its dialog. */
export default function MakePdfButton({
  invoiceId,
  number,
  look,
  disabled = false,
  onMade,
}: MakePdfButtonProps) {
  // Hooks
  const copy = useCopy(gstAlreadyInvoicedContent)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleMade = () => {
    setOpen(false)
    onMade()
  }

  // Render logic
  return (
    <>
      {look === 'link' ? (
        <button
          type="button"
          className="text-link underline-offset-2 hover:underline disabled:opacity-50"
          aria-label={copy.makePdfLabel(number)}
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          {copy.makePdf}
        </button>
      ) : (
        <Button disabled={disabled} onClick={() => setOpen(true)}>
          <FileText aria-hidden="true" />
          {copy.makePdf}
        </Button>
      )}
      <MakePdfDialog
        open={open}
        onOpenChange={setOpen}
        invoiceId={invoiceId}
        number={number}
        onMade={handleMade}
      />
    </>
  )
}
