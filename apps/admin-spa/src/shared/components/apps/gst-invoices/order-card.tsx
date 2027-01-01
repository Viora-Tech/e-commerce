'use client'

import { validateGstin } from '@commerce/core/gstin'
import { FileText, ReceiptIcon, RefreshCw, Save, Settings } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { GST_INVOICES_CHANGED } from '@/apps/order-action-procedures'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import { appsContent } from '@/data/apps'
import { gstAlreadyInvoicedContent } from '@/data/gst-already-invoiced'
import { gstInvoicesContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDay } from '@/lib/format-date'
import { formatPaise } from '@/lib/money'
import { useRouter } from '@/lib/navigation'
import ChallanRows from './challan-rows'
import MakePdfButton from './make-pdf-button'
import OrderCardChanges from './order-card-changes'
import { openFile, saveFile } from './save-file'

type OrderCardProps = { orderId: string }

type Data = Awaited<ReturnType<typeof api.gstInvoices.forOrder>>
const APP = '/apps/gst-invoices'

/** Recorded from outside Koomerce and still without a PDF (Make PDF draws one). */
const noPdf = (d: Data['documents'][number]) => d.source === 'external' && d.pdfStatus === 'none'

const cleanGstin = (v: string) => (v.trim() ? v.trim().toUpperCase() : null)

const POLL_MS = 5000
/** Five minutes: a queue the merchant issues by hand can wait for days. */
const MAX_POLLS = 60

/** A queued tax invoice, or an issued document whose PDF the worker has not drawn yet. */
const isWaiting = (d: Data) =>
  d.documents.some(
    (x) =>
      (x.kind === 'tax_invoice' && x.status === 'draft') ||
      (x.status === 'issued' && x.pdfStatus === 'pending'),
  )

/**
 * GST documents on the order page as one line each (Figma "Order page · Right column review",
 * change 7): "No invoice yet · Add to queue", then "INV-12 · Download invoice" once issued.
 * Slips, the buyer GSTIN, regenerate and the app's pages sit behind the card's menu; credit
 * notes for refunds and the change guide show under the line when they apply.
 */
export default function OrderCard({ orderId }: OrderCardProps) {
  // Hooks
  const copy = useCopy(gstInvoicesContent.orderCard)
  const apps = useCopy(appsContent)
  const router = useRouter()
  const outsideCopy = useCopy(gstAlreadyInvoicedContent)
  const [data, setData] = useState<Data | null>(null)
  /** The first read failed: the card says so with Try again instead of hiding itself. */
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [gstin, setGstin] = useState('')
  const [editingGstin, setEditingGstin] = useState(false)
  const polls = useRef(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is Try again
  useEffect(() => {
    setFailed(false)
    api.gstInvoices.forOrder({ orderId }).then(
      (d) => {
        setData(d)
        setGstin(d.documents.find((x) => x.kind === 'tax_invoice')?.buyerGstin ?? '')
      },
      () => setFailed(true),
    )
  }, [orderId, attempt])

  // "Generate GST invoice" and "Add to invoice queue" in the page's menus say so (issue 1009).
  useEffect(() => {
    const onChanged = () => {
      polls.current = 0
      void api.gstInvoices.forOrder({ orderId }).then(setData)
    }
    window.addEventListener(GST_INVOICES_CHANGED, onChanged)
    return () => window.removeEventListener(GST_INVOICES_CHANGED, onChanged)
  }, [orderId])

  // While an invoice waits in the queue or its PDF is still rendering, look again a little later,
  // so it turns into a View / Download row without a reload. Each answer sets `data`, which
  // schedules the next look; it stops once nothing waits or after MAX_POLLS looks.
  useEffect(() => {
    if (!data || !isWaiting(data) || polls.current >= MAX_POLLS) return
    const timer = window.setTimeout(() => {
      polls.current += 1
      void api.gstInvoices.forOrder({ orderId }).then(setData)
    }, POLL_MS)
    return () => window.clearTimeout(timer)
  }, [orderId, data])

  // Helpers
  const reload = async () => setData(await api.gstInvoices.forOrder({ orderId }))
  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await fn()
      await reload()
      if (done) toast.success(done)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(null)
    }
  }

  // Event handlers
  const handleQueue = () =>
    run(
      'queue',
      async () => {
        await api.gstInvoices.queue.add({ orderIds: [orderId] })
        // The sidebar's Queue count comes from the server layout.
        router.refresh()
      },
      copy.queued,
    )
  const handleSlip = (kind: 'packing_slip' | 'order_confirmation') =>
    run(kind, () => api.gstInvoices.issue({ orderId, kind }))
  const handleDownload = (id: string) =>
    run(`dl-${id}`, async () => saveFile(await api.gstInvoices.download({ id })))
  const handleView = (id: string) =>
    run(`view-${id}`, () => openFile(() => api.gstInvoices.download({ id })))
  const handleRegenerate = (id: string) =>
    run(`re-${id}`, () => api.gstInvoices.regenerate({ id, buyerGstin: cleanGstin(gstin) }))
  const handleCredit = (refundId: string) =>
    run(`cn-${refundId}`, () => api.gstInvoices.creditNote({ refundId }))

  // Early returns
  if (!data && failed) {
    return (
      <DataCard title={copy.title}>
        <LoadFailedState
          heading={apps.couldNotLoad.details}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </DataCard>
    )
  }
  if (!data) return <DataCardSkeleton fields={0} lines={2} />

  // Render logic
  const invoice = data.documents.find((d) => d.kind === 'tax_invoice' && d.status !== 'cancelled')
  const credited = new Set(data.documents.map((d) => d.refundId).filter(Boolean))
  const openRefunds =
    invoice?.status === 'issued' && data.enabled.credit_note
      ? data.refunds.filter((r) => !credited.has(r.id))
      : []
  const buyerGstin = cleanGstin(gstin)
  const gstinBad = buyerGstin !== null && !validateGstin(buyerGstin).ok
  const editable = invoice && (invoice.status === 'draft' || !invoice.reportedPeriod)
  const slips = (['packing_slip', 'order_confirmation'] as const).filter(
    (k) => data.enabled[k] && !data.documents.some((d) => d.kind === k),
  )
  const issued = data.documents.filter((d) => d.status !== 'draft')
  const canRegenerate =
    invoice?.status === 'issued' &&
    !invoice.reportedPeriod &&
    !(invoice.source === 'external' && !invoice.number)
  const link = 'text-link underline-offset-2 hover:underline disabled:opacity-50'

  return (
    <DataCard
      title={copy.title}
      menu={[
        { label: copy.all, icon: FileText, href: `${APP}/invoices` },
        ...slips.map((k) => ({
          label: k === 'packing_slip' ? copy.issueSlip : copy.issueConfirmation,
          icon: ReceiptIcon,
          onSelect: () => void handleSlip(k),
          disabled: busy !== null,
        })),
        {
          label: copy.editGstin,
          icon: Save,
          onSelect: () => setEditingGstin(true),
          hidden: !editable,
        },
        {
          label: copy.regenerate,
          icon: RefreshCw,
          onSelect: () => (invoice ? void handleRegenerate(invoice.id) : undefined),
          hidden: !canRegenerate,
          disabled: busy !== null,
        },
        { label: copy.settings, icon: Settings, href: `${APP}/settings`, separatorBefore: true },
      ]}
    >
      <div className="flex flex-col gap-3 text-body">
        {/* No live tax invoice: a cancelled one, a packing slip or a confirmation still lets it queue. */}
        {!invoice ? (
          <p>
            <span className="text-muted-foreground">{copy.noInvoice}</span>
            {data.enabled.tax_invoice ? (
              <>
                <span className="text-muted-foreground"> · </span>
                <button
                  type="button"
                  className={link}
                  disabled={busy !== null}
                  onClick={handleQueue}
                >
                  {copy.addToQueue}
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        {invoice?.status === 'draft' ? (
          <p>
            <span className="text-muted-foreground">{copy.inQueue} · </span>
            <Link href={APP} className={link}>
              {copy.openQueue}
            </Link>
          </p>
        ) : null}
        {issued.map((d) => (
          <div key={d.id} className="flex flex-col gap-0.5">
            <p className="min-w-0">
              <Link href={`${APP}/invoices/${d.id}`} className="hover:underline">
                {d.number ?? copy.kinds[d.kind]}
              </Link>
              <span className="text-muted-foreground">
                {d.kind === 'tax_invoice' ? '' : ` · ${copy.kinds[d.kind]}`}
                {` · ${formatPaise(d.totalPaise)}`}
                {d.status === 'cancelled' ? ` · ${copy.statuses.cancelled}` : ''}
                {d.pdfStatus === 'failed' ? ` · ${copy.pdfFailed}` : ''}
                {' · '}
              </span>
              {noPdf(d) && d.status === 'issued' && d.kind === 'tax_invoice' && d.number ? (
                <MakePdfButton
                  invoiceId={d.id}
                  number={d.number}
                  look="link"
                  disabled={busy !== null}
                  onMade={() => void reload()}
                />
              ) : noPdf(d) ? (
                <button
                  type="button"
                  className={link}
                  disabled={busy !== null}
                  onClick={() => handleView(d.id)}
                >
                  {copy.view}
                </button>
              ) : (
                <button
                  type="button"
                  className={link}
                  disabled={busy !== null}
                  onClick={() => handleDownload(d.id)}
                >
                  {d.kind === 'tax_invoice' ? copy.downloadInvoice : copy.download}
                </button>
              )}
            </p>
            {d.source === 'external' ? (
              <span className="text-caption text-muted-foreground">
                {!d.number
                  ? `${outsideCopy.noDetails}. ${outsideCopy.noDetailsBody}`
                  : !noPdf(d)
                    ? `${outsideCopy.pdfMade} · ${formatDay(d.invoiceDate ?? d.issuedAt)}`
                    : d.status === 'cancelled'
                      ? outsideCopy.cancelledNoPdf
                      : outsideCopy.outside}
              </span>
            ) : d.status !== 'cancelled' ? (
              <span className="text-caption text-muted-foreground">
                {formatDay(d.invoiceDate ?? d.issuedAt)}
              </span>
            ) : null}
          </div>
        ))}
        <ChallanRows orderId={orderId} challans={data.challans} />
        {invoice?.status === 'issued' ? (
          <OrderCardChanges invoiceId={invoice.id} reported={invoice.reportedPeriod !== null} />
        ) : null}
        {openRefunds.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3">
            <span className="text-caption text-muted-foreground">
              {copy.refundLabel(formatPaise(r.amountPaise))}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => handleCredit(r.id)}
            >
              <ReceiptIcon strokeWidth={1.6} aria-hidden="true" />
              {copy.creditNote}
            </Button>
          </div>
        ))}
        {openRefunds.length && invoice?.buyerGstin ? (
          <p className="text-caption text-muted-foreground">{copy.b2bNotice}</p>
        ) : null}
        {editable && (editingGstin || invoice.buyerGstin) ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`buyer-gstin-${orderId}`} className="text-caption">
              {copy.buyerGstin}
            </Label>
            <div className="flex gap-2">
              <Input
                size="sm"
                id={`buyer-gstin-${orderId}`}
                value={gstin}
                maxLength={15}
                aria-invalid={gstinBad || undefined}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="27AAPFU0939F1ZV"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null || gstinBad}
                onClick={() => handleRegenerate(invoice.id)}
              >
                <Save strokeWidth={1.6} aria-hidden="true" />
                {copy.saveGstin}
              </Button>
            </div>
            <span className="text-caption text-muted-foreground">{copy.buyerGstinHelp}</span>
          </div>
        ) : null}
      </div>
    </DataCard>
  )
}
