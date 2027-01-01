'use client'

import { RefreshCw, Save } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import CopyButton from '@/components/fields/copy-button'
import DateField from '@/components/fields/date-field'
import BackLink from '@/components/layout/back-link'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import PageHeaderSkeleton from '@/components/layout/page-header-skeleton'
import StatusLabel from '@/components/status/status-label'
import { appsContent } from '@/data/apps'
import { gstAlreadyInvoicedContent } from '@/data/gst-already-invoiced'
import { gstInvoiceRefreshContent } from '@/data/gst-invoice-refresh'
import { gstCustomerPaidContent, gstInvoicesContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDay } from '@/lib/format-date'
import { formatPaise, formatShopperMoney } from '@/lib/money'
import { routes } from '@/lib/routes'
import InvoiceDetailActions from './invoice-detail-actions'
import InvoiceLinesCard from './invoice-lines-card'
import InvoiceVersionsCard from './invoice-versions-card'
import MakePdfButton from './make-pdf-button'
import { openFile, saveFile } from './save-file'
import TextField from './text-field'
import UndoRecordedCard from './undo-recorded-card'

type Doc = Awaited<ReturnType<typeof api.gstInvoices.get>>

type Shipping = {
  portCode: string
  shippingBillNumber: string
  shippingBillDate: string
  currency: string
  exchangeRate: string
}

const shippingOf = (doc: Doc): Shipping => ({
  portCode: doc.snapshot.exportSupply?.portCode ?? '',
  shippingBillNumber: doc.snapshot.exportSupply?.shippingBillNumber ?? '',
  shippingBillDate: doc.snapshot.exportSupply?.shippingBillDate ?? '',
  currency: doc.snapshot.exportSupply?.currency ?? '',
  exchangeRate: doc.snapshot.exportSupply?.exchangeRate?.toString() ?? '',
})

/** One issued document: its facts, the PDF, export details and cancellation. */
export default function InvoiceDetail({ params }: AppPageProps) {
  // Hooks
  const copy = useCopy(gstInvoicesContent.detail)
  const paidCopy = useCopy(gstCustomerPaidContent)
  const refreshCopy = useCopy(gstInvoiceRefreshContent)
  const kinds = useCopy(gstInvoicesContent.kinds)
  const apps = useCopy(appsContent)
  const outsideCopy = useCopy(gstAlreadyInvoicedContent)
  const [ship, setShip] = useState<Shipping | null>(null)
  const {
    data: doc,
    failed,
    retry,
    setData: setDoc,
  } = useLoad(async () => {
    const d = await api.gstInvoices.get({ id: params.id ?? '' })
    setShip(shippingOf(d))
    return d
  }, [params.id])
  // Edit invoice (header ⋯ menu): may it be edited now, its form and its history.
  const { data: edit, retry: retryEdit } = useLoad(
    () => api.gstInvoices.getEdit({ id: params.id ?? '' }),
    [params.id],
  )
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  // Helpers
  const run = async (action: string, fn: () => Promise<void>, done?: string) => {
    setBusy(action)
    try {
      await fn()
      const d = await api.gstInvoices.get({ id: params.id ?? '' })
      setDoc(d)
      if (done) toast.success(done)
    } catch (err) {
      toast.error(errorText(err, copy.cancel))
    } finally {
      setBusy(null)
    }
  }

  const setShipField = (k: keyof Shipping) => (v: string) =>
    setShip((cur) => (cur ? { ...cur, [k]: v } : cur))

  // Event handlers
  const handleDownload = () =>
    run('download', async () => saveFile(await api.gstInvoices.download({ id: params.id ?? '' })))
  // Opens the PDF in a new tab, where the browser's viewer prints it (as the list's bulk Print does).
  const handlePrint = () =>
    run('print', async () => openFile(() => api.gstInvoices.download({ id: params.id ?? '' })))
  const handleCancel = () =>
    run(
      'cancel',
      async () => {
        await api.gstInvoices.cancel({ id: params.id ?? '', reason })
      },
      copy.cancelled,
    )
  /** Saved in the Edit invoice sheet: show the rebuilt invoice and its history. */
  const handleEdited = () => {
    retryEdit()
    return run('edit', async () => undefined)
  }
  const handleRefreshGst = () =>
    run('refresh', async () => {
      const r = await api.gstInvoices.refreshGst({ id: params.id ?? '' })
      toast.success(refreshCopy.done(r.changedLines))
    })
  const handleShipping = () =>
    run(
      'shipping',
      async () => {
        if (!ship) return
        await api.gstInvoices.regenerate({
          id: params.id ?? '',
          exportDetails: {
            portCode: ship.portCode || null,
            shippingBillNumber: ship.shippingBillNumber || null,
            shippingBillDate: ship.shippingBillDate || null,
            currency: ship.currency ? ship.currency.toUpperCase() : null,
            exchangeRate: ship.exchangeRate ? Number(ship.exchangeRate) : null,
          },
        })
      },
      copy.saved,
    )

  // Early returns
  if (failed) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink href={routes.apps.page('gst-invoices', 'invoices')} label={copy.back} />
        <LoadFailedState
          size="page"
          heading={apps.couldNotLoad.invoice}
          failed={failed}
          onRetry={retry}
        />
      </div>
    )
  }
  if (!doc || !ship) {
    // The page's frame: back link, title with Email to buyer and its ⋯ menu, the buyer and lines cards.
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <PageHeaderSkeleton back actions={2} />
        <DataCardSkeleton fields={0} lines={3} />
        <DataCardSkeleton fields={0} lines={4} />
      </div>
    )
  }

  // Render logic
  const s = doc.snapshot
  /** Recorded, invoiced outside Koomerce. */
  const recorded = doc.source === 'external'
  /** Recorded, and its PDF made here with Make PDF: prints and downloads like any invoice. */
  const pdfMade = recorded && doc.pdfStatus !== 'none'
  /** Recorded with no PDF: nothing to print or download until Make PDF. */
  const outside = recorded && !pdfMade
  /** Recorded without number or date: in the previous system's returns, not ours. */
  const noDetails = outside && !doc.number
  const live = doc.kind === 'tax_invoice' && doc.status === 'issued' && !doc.reportedPeriod
  /** "Already invoiced" can be undone until the month is filed (the server checks it too). */
  const undoable = recorded && live
  /** Make PDF: an issued recorded invoice with its number and date (owner, 5 Dec 2026). */
  const canMakePdf =
    outside && doc.kind === 'tax_invoice' && doc.status === 'issued' && doc.number !== null
  const recordedNote = noDetails
    ? outsideCopy.noDetailsBody
    : pdfMade
      ? outsideCopy.pdfMadeHelp
      : outside && doc.status === 'cancelled'
        ? outsideCopy.cancelledNoPdf
        : outsideCopy.outsideBody
  // One without details is only undone: cancelling would queue the order again.
  const cancellable = live && !noDetails
  /** Recalculate GST also takes a queued draft, before it has a number. */
  const refreshable = cancellable || (doc.kind === 'tax_invoice' && doc.status === 'draft')
  const facts = [
    {
      label: copy.fields.number,
      // The number's copy button lives here; the title already shows the number.
      value: doc.number ? (
        <span className="group/row flex items-center gap-1">
          {doc.number}
          <CopyButton value={doc.number} what={copy.fields.number} />
        </span>
      ) : (
        '-'
      ),
    },
    { label: copy.fields.series, value: doc.seriesId ?? '-' },
    { label: copy.fields.date, value: doc.invoiceDate ? formatDay(doc.invoiceDate) : '-' },
    { label: copy.fields.order, value: s.order.name },
    ...(s.inCurrency
      ? [
          {
            label: copy.fields.total,
            value: formatShopperMoney(s.inCurrency.totals.totalPaise, s.inCurrency.currency),
          },
          { label: paidCopy.rupeeValue, value: formatPaise(s.totals.totalPaise) },
        ]
      : [{ label: copy.fields.total, value: formatPaise(s.totals.totalPaise) }]),
    // The same amount twice says nothing; after a hand edit the two can differ.
    ...(s.customerPaid && s.customerPaid.amountMinor !== s.inCurrency?.totals.totalPaise
      ? [
          {
            label: paidCopy.label,
            value: formatShopperMoney(s.customerPaid.amountMinor, s.customerPaid.currency),
          },
        ]
      : []),
  ]

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={`${kinds[doc.kind]} ${doc.number ?? ''}`.trim()}
        back={{ label: copy.back, href: routes.apps.page('gst-invoices', 'invoices') }}
        badges={<StatusLabel kind="gstDoc" value={doc.status} variant="soft" />}
        summary={copy.summary(s.order.name, doc.invoiceDate ? formatDay(doc.invoiceDate) : null)}
        actions={
          outside ? (
            <span className="flex items-center gap-3">
              <span className="text-body text-muted-foreground">
                {noDetails ? outsideCopy.noDetails : outsideCopy.outside}
              </span>
              {canMakePdf ? (
                <MakePdfButton
                  invoiceId={doc.id}
                  number={doc.number ?? s.order.name}
                  look="button"
                  disabled={busy !== null}
                  onMade={handleEdited}
                />
              ) : null}
            </span>
          ) : (
            <InvoiceDetailActions
              invoiceId={doc.id}
              orderId={doc.orderId}
              number={doc.number ?? s.order.name}
              snapshot={s}
              edit={edit}
              onEdited={handleEdited}
              buyerEmail={doc.buyerEmail}
              busy={busy}
              onPrint={handlePrint}
              onDownload={handleDownload}
            />
          )
        }
      />
      <DataCard bodyClassName="flex flex-col" title={s.buyer.name}>
        <dl className="grid gap-3 sm:grid-cols-3">
          {facts.map((f) => (
            <div key={f.label} className="flex flex-col gap-0.5">
              <dt className="text-caption text-muted-foreground">{f.label}</dt>
              <dd className="text-body">{f.value}</dd>
            </div>
          ))}
        </dl>
        {s.exportSupply ? (
          <p className="mt-3 text-caption font-medium">{s.exportSupply.endorsement}</p>
        ) : null}
        {s.inCurrency ? (
          <p className="mt-3 text-caption text-muted-foreground">{paidCopy.madeIn}</p>
        ) : null}
        {s.customerPaid ? (
          <p className="mt-3 text-caption text-muted-foreground">
            {s.customerPaid.settled ? paidCopy.settled : paidCopy.pending}
          </p>
        ) : null}
        {recorded ? (
          <p className="mt-3 text-caption text-muted-foreground">{recordedNote}</p>
        ) : null}
        {doc.reportedPeriod ? (
          <p className="mt-3 text-caption text-muted-foreground">
            {copy.reported(doc.reportedPeriod)}
          </p>
        ) : null}
        {doc.reportedPeriod && s.buyer.gstin ? (
          <p className="mt-1 text-caption text-muted-foreground">{copy.b2bCreditNotice}</p>
        ) : null}
      </DataCard>
      <InvoiceLinesCard snapshot={s} />
      {edit && !recorded ? (
        <InvoiceVersionsCard invoiceId={doc.id} versions={edit.versions} />
      ) : null}
      {s.exportSupply && doc.status !== 'cancelled' && !doc.reportedPeriod ? (
        <DataCard bodyClassName="flex flex-col" title={copy.shipping}>
          <div className="grid gap-3 md:grid-cols-3">
            <TextField
              id="exp-port"
              label={copy.port}
              value={ship.portCode}
              maxLength={10}
              onChange={setShipField('portCode')}
            />
            <TextField
              id="exp-bill"
              label={copy.billNo}
              value={ship.shippingBillNumber}
              maxLength={20}
              onChange={setShipField('shippingBillNumber')}
            />
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="exp-date">{copy.billDate}</FieldLabel>
              <DateField
                id="exp-date"
                value={ship.shippingBillDate}
                onChange={(v) => setShipField('shippingBillDate')(v)}
              />
            </div>
            <TextField
              id="exp-cur"
              label={copy.currency}
              value={ship.currency}
              maxLength={3}
              onChange={setShipField('currency')}
            />
            <TextField
              id="exp-rate"
              label={copy.rate}
              value={ship.exchangeRate}
              inputMode="numeric"
              maxLength={10}
              onChange={setShipField('exchangeRate')}
            />
          </div>
          <Button
            className="mt-3 self-end"
            variant="outline"
            disabled={busy !== null}
            onClick={handleShipping}
            loading={busy === 'shipping'}
          >
            <Save aria-hidden="true" />
            {copy.saveShipping}
          </Button>
        </DataCard>
      ) : null}
      {undoable ? (
        <UndoRecordedCard
          invoiceId={doc.id}
          number={doc.number ?? s.order.name}
          disabled={busy !== null}
        />
      ) : null}
      {refreshable ? (
        <DataCard bodyClassName="flex flex-col" title={refreshCopy.title}>
          <p className="text-body text-muted-foreground">{refreshCopy.body}</p>
          <Button
            className="mt-3 self-start"
            variant="outline"
            disabled={busy !== null}
            onClick={handleRefreshGst}
            loading={busy === 'refresh'}
          >
            <RefreshCw aria-hidden="true" />
            {refreshCopy.button}
          </Button>
        </DataCard>
      ) : null}
      {cancellable ? (
        <DataCard bodyClassName="flex flex-col" title={copy.cancel}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              size="lg"
              aria-label={copy.cancelReason}
              placeholder={copy.cancelReason}
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button
              variant="destructive"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={handleCancel}
              loading={busy === 'cancel'}
            >
              {copy.cancel}
            </Button>
          </div>
        </DataCard>
      ) : null}
    </div>
  )
}
