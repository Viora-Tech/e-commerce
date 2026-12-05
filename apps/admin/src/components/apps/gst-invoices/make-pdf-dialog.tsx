'use client'

import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { gstAlreadyInvoicedContent } from '@/data/gst-already-invoiced'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDay } from '@/lib/format-date'
import { formatPaise } from '@/lib/money'

type Check = Awaited<ReturnType<typeof api.gstInvoices.recordedPdfCheck>>

type MakePdfDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The invoice recorded with "Already invoiced" (`source` external), still without a PDF. */
  invoiceId: string
  number: string
  /** The PDF was made: the caller reads the invoice again. */
  onMade: () => void
  /** Inside a clickable table row. */
  stopPropagation?: boolean
}

/**
 * "Make PDF" on a recorded invoice (owner, 5 Dec 2026): asks first, saying the recorded number
 * and date stay and no number is taken. When the order now works out differently from the
 * record, it shows both sets of figures and the PDF keeps the recorded ones; a refusal (for
 * example a cancelled invoice) shows the server's reason with the confirm button off.
 */
export default function MakePdfDialog({
  open,
  onOpenChange,
  invoiceId,
  number,
  onMade,
  stopPropagation = false,
}: MakePdfDialogProps) {
  // Hooks
  const copy = useCopy(gstAlreadyInvoicedContent)
  const [check, setCheck] = useState<Check | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setCheck(null)
    setProblem(null)
    api.gstInvoices.recordedPdfCheck({ id: invoiceId }).then(
      (c) => !cancelled && setCheck(c),
      (err) => !cancelled && setProblem(errorText(err, copy.makePdfFailed)),
    )
    return () => {
      cancelled = true
    }
  }, [open, invoiceId, copy.makePdfFailed])

  // Event handlers
  const handleConfirm = async () => {
    try {
      await api.gstInvoices.makeRecordedPdf({ id: invoiceId, acceptDifference: check?.differs })
    } catch (err) {
      toast.error(errorText(err, copy.makePdfFailed))
      throw err
    }
    toast.success(copy.madePdf(number))
    onMade()
  }

  // Render logic
  return (
    <ConfirmDialog
      tone="default"
      open={open}
      onOpenChange={onOpenChange}
      title={copy.makePdfTitle(number)}
      body={check ? copy.makePdfBody(check.number, formatDay(check.invoiceDate)) : undefined}
      confirmLabel={check?.differs ? copy.makePdfKeep : copy.makePdfConfirm}
      confirmDisabled={!check}
      stopPropagation={stopPropagation}
      onConfirm={handleConfirm}
    >
      {problem ? (
        <Alert tone="danger">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : !check ? (
        <p className="text-body text-muted-foreground">{copy.makePdfChecking}</p>
      ) : check.differs ? (
        <Alert tone="warning">
          <AlertDescription className="flex flex-col gap-1">
            <span>{copy.makePdfDiffers}</span>
            <span>
              {copy.makePdfRecorded(
                formatPaise(check.recorded.taxablePaise),
                formatPaise(check.recorded.taxPaise),
              )}
            </span>
            <span>
              {copy.makePdfOrder(
                formatPaise(check.order.taxablePaise),
                formatPaise(check.order.taxPaise),
              )}
            </span>
          </AlertDescription>
        </Alert>
      ) : check.usesOrder ? (
        <p className="text-body text-muted-foreground">{copy.makePdfUsesOrder}</p>
      ) : null}
    </ConfirmDialog>
  )
}
