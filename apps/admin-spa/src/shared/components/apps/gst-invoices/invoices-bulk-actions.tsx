'use client'

import { Download, Printer, RefreshCw, Send } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import { gstInvoiceActionsContent } from '@/data/gst-invoice-actions'
import { gstInvoiceBulkRefreshContent } from '@/data/gst-invoice-refresh'
import { gstInvoicesContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { openFile, saveFile } from './save-file'

type InvoicesBulkActionsProps = {
  /** The ticked documents (or every one the filter matches, after "Select all"). */
  ids: string[]
  /** Recalculate GST is for tax invoices only. */
  taxInvoices: boolean
  /** Printing or downloading clears "Not printed": the list reads its rows again. */
  onChanged: () => void
  /** An email batch was queued: the page polls its progress. */
  onEmailQueued: (batch: { batchId: string; total: number }) => void
}

/**
 * The Invoices bulk bar's actions (owner, 28 Nov 2026): Email to buyers as the one main button,
 * then a ⋯ menu with the zip of PDFs, one PDF to print and Recalculate GST (tax invoices only).
 */
export default function InvoicesBulkActions({
  ids,
  taxInvoices,
  onChanged,
  onEmailQueued,
}: InvoicesBulkActionsProps) {
  // Hooks
  const copy = useCopy(gstInvoicesContent.list)
  const refreshCopy = useCopy(gstInvoiceBulkRefreshContent)
  const actionsCopy = useCopy(gstInvoiceActionsContent.bulk)
  const [busy, setBusy] = useState<string | null>(null)

  // Helpers
  /**
   * Before a print or zip: refuse when no ticked document has a PDF (recorded invoices have
   * none until Make PDF), else return how many will be left out (#1842).
   */
  const checkPdfs = async () => {
    const r = await api.gstInvoices.checkBulkPdfs({ ids })
    if (r.withPdf === 0) throw new Error(actionsCopy.noPdf)
    return r.skipped
  }
  const reportLeftOut = (skipped: number) => {
    if (skipped > 0) toast.info(actionsCopy.leftOut(skipped))
  }
  const run = async (action: string, fn: () => Promise<void>) => {
    setBusy(action)
    const id = toast.loading(copy.working)
    try {
      await fn()
      toast.dismiss(id)
    } catch (err) {
      toast.error(errorText(err, copy.failed), { id })
    } finally {
      setBusy(null)
    }
  }

  // Event handlers
  const handleDownload = () =>
    run('download', async () => {
      const skipped = await checkPdfs()
      saveFile(await api.gstInvoices.bulkDownload({ ids }))
      reportLeftOut(skipped)
      onChanged()
    })
  const handlePrint = () =>
    run('print', async () => {
      let skipped = 0
      // The check runs inside openFile, after the print tab opened at the click: a refusal closes it.
      await openFile(async () => {
        skipped = await checkPdfs()
        return api.gstInvoices.bulkPrint({ ids })
      })
      reportLeftOut(skipped)
      onChanged()
    })
  const handleRecalculate = () =>
    run('recalculate', async () => {
      const r = await api.gstInvoices.bulkRefreshGst({ ids })
      toast.success(refreshCopy.done(r.updated, r.unchanged, r.skipped))
      onChanged()
    })
  const handleEmail = () =>
    run('email', async () => {
      const r = await api.gstInvoices.bulkEmail({ ids })
      onEmailQueued(r)
      toast.success(copy.emailQueued(r.total))
    })

  // Render logic
  return (
    <>
      <Button size="sm" disabled={busy !== null} onClick={handleEmail} loading={busy === 'email'}>
        <Send />
        {copy.email}
      </Button>
      <ActionMenu
        label={actionsCopy.more}
        variant="outline"
        disabled={busy !== null}
        loading={busy !== null && busy !== 'email'}
        items={[
          { label: copy.download, icon: Download, onSelect: handleDownload },
          { label: copy.print, icon: Printer, onSelect: handlePrint },
          {
            label: refreshCopy.button,
            icon: RefreshCw,
            onSelect: handleRecalculate,
            hidden: !taxInvoices,
          },
        ]}
      />
    </>
  )
}
