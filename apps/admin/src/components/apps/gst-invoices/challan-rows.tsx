'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { GST_INVOICES_CHANGED, MAKE_CHALLAN } from '@/apps/order-action-procedures'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { gstChallanContent } from '@/data/gst-challan'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDay } from '@/lib/format-date'
import { formatPaise } from '@/lib/money'
import ChallanDialog from './challan-dialog'
import { openFile, saveFile } from './save-file'

type Challan = Awaited<ReturnType<typeof api.gstInvoices.forOrder>>['challans'][number]

type ChallanRowsProps = { orderId: string; challans: Challan[] }

const LINK = 'text-link underline-offset-2 hover:underline disabled:opacity-50'

/** The card and the order's More actions both listen: they read the order's documents again. */
const announce = () => window.dispatchEvent(new Event(GST_INVOICES_CHANGED))

/**
 * The order's delivery challans on its Invoices card, each printed again under the same number or
 * cancelled, and the dialog that "Make delivery challan" in More actions opens.
 */
export default function ChallanRows({ orderId, challans }: ChallanRowsProps) {
  // Hooks
  const copy = useCopy(gstChallanContent)
  const [making, setMaking] = useState(false)
  const [cancelling, setCancelling] = useState<Challan | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onAsked = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== orderId) return
      e.preventDefault()
      setMaking(true)
    }
    window.addEventListener(MAKE_CHALLAN, onAsked)
    return () => window.removeEventListener(MAKE_CHALLAN, onAsked)
  }, [orderId])

  // Helpers
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      toast.error(errorText(err, copy.row.failed))
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handlePrint = (id: string) =>
    run(() => openFile(() => api.gstInvoices.challans.download({ id })))
  const handleDownload = (id: string) =>
    run(async () => saveFile(await api.gstInvoices.challans.download({ id })))
  const handleCancel = async () => {
    if (!cancelling) return
    try {
      const { number } = await api.gstInvoices.challans.cancel({ id: cancelling.id })
      toast.success(copy.cancel.done(number))
      announce()
    } catch (err) {
      toast.error(errorText(err, copy.cancel.failed))
      throw err
    }
  }

  // Render logic
  return (
    <>
      {challans.map((c) => (
        <div key={c.id} className="flex flex-col gap-0.5">
          <p className="min-w-0">
            {c.number}
            <span className="text-muted-foreground">
              {` · ${copy.row.kind} · ${formatPaise(c.valuePaise)}`}
              {c.status === 'cancelled' ? ` · ${copy.row.cancelled}` : ''}
              {' · '}
            </span>
            <button
              type="button"
              className={LINK}
              disabled={busy}
              onClick={() => void handlePrint(c.id)}
            >
              {copy.row.print}
            </button>
            <span className="text-muted-foreground"> · </span>
            <button
              type="button"
              className={LINK}
              disabled={busy}
              onClick={() => void handleDownload(c.id)}
            >
              {copy.row.download}
            </button>
            {c.status === 'issued' ? (
              <>
                <span className="text-muted-foreground"> · </span>
                <button
                  type="button"
                  className={LINK}
                  disabled={busy}
                  onClick={() => setCancelling(c)}
                >
                  {copy.row.cancel}
                </button>
              </>
            ) : null}
          </p>
          <span className="text-caption text-muted-foreground">{formatDay(c.issuedAt)}</span>
        </div>
      ))}
      {making ? (
        <ChallanDialog orderId={orderId} onClose={() => setMaking(false)} onMade={announce} />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={copy.cancel.title(cancelling?.number ?? '')}
        body={copy.cancel.body}
        confirmLabel={copy.cancel.confirm}
        cancelLabel={copy.cancel.keep}
        onConfirm={handleCancel}
      />
    </>
  )
}
