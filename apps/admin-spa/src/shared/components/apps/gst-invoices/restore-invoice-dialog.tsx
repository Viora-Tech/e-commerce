'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { gstInvoiceEditContent } from '@/data/gst-invoice-edit'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDate } from '@/lib/format-date'
import InvoiceDateField from './invoice-date-field'
import TextField from './text-field'

type Edit = Awaited<ReturnType<typeof api.gstInvoices.getEdit>>

type RestoreInvoiceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  invoiceId: string
  number: string
  /** The date it had when cancelled, `YYYY-MM-DD` (IST). */
  currentDay: string
  dates: Edit['dates']
  /** A queued draft for the same parcel is removed on restore. */
  draftQueued: boolean
  onRestored: () => void
}

/** A `YYYY-MM-DD` day as "2 Dec 2026". */
const dayText = (day: string) => formatDate(`${day}T12:00:00+05:30`)

/**
 * "Restore invoice" (undo cancel, owner 3 Dec 2026): a reason, and optionally a new date
 * between the invoices before and after this number. The server checks the month, the GSTR-1
 * due date and the series order again, removes a queued draft for the same parcel and draws
 * the PDF again.
 */
export default function RestoreInvoiceDialog({
  open,
  onOpenChange,
  invoiceId,
  number,
  currentDay,
  dates,
  draftQueued,
  onRestored,
}: RestoreInvoiceDialogProps) {
  // Hooks
  const copy = useCopy(gstInvoiceEditContent.restore)
  const [day, setDay] = useState(currentDay)
  const [reason, setReason] = useState('')

  // Event handlers
  const handleConfirm = async () => {
    try {
      await api.gstInvoices.restore({
        id: invoiceId,
        reason: reason.trim(),
        invoiceDate: day && day !== currentDay ? day : null,
      })
      toast.success(copy.done)
      onRestored()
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
      title={copy.title(number)}
      body={draftQueued ? `${copy.body} ${copy.draft}` : copy.body}
      confirmLabel={copy.confirm}
      tone="default"
      confirmDisabled={reason.trim().length < 3}
      onConfirm={handleConfirm}
    >
      <div className="flex flex-col gap-4">
        {dates ? (
          <InvoiceDateField
            id="restore-date"
            value={day}
            onChange={setDay}
            range={dates}
            note={copy.keepDate(dayText(currentDay))}
          />
        ) : null}
        <TextField
          id="restore-reason"
          label={copy.reason}
          help={copy.reasonHelp}
          value={reason}
          maxLength={200}
          onChange={setReason}
        />
      </div>
    </ConfirmDialog>
  )
}
