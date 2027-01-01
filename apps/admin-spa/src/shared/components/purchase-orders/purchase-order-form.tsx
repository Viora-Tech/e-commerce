'use client'

import {
  PURCHASE_CURRENCY_CODES,
  type PurchaseCurrency,
  remainingOf,
} from '@commerce/core/inventory'
import { Package } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import { saveFile } from '@/components/apps/gst-invoices/save-file'
import type { StoreLocation } from '@/components/inventory/location-select'
import NotesCard from '@/components/inventory/notes-card'
import ChargesCard from '@/components/landed-cost/charges-card'
import LandedCostCard from '@/components/landed-cost/landed-cost-card'
import { updatePastOrders } from '@/components/landed-cost/past-order-costs'
import type { CostPreview } from '@/components/landed-cost/types'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import SaveBar from '@/components/layout/save-bar'
import DocumentsCard from '@/components/purchase-documents/documents-card'
import StatusLabel from '@/components/status/status-label'
import type { PickedSupplier } from '@/components/suppliers/new-supplier-dialog'
import {
  type PurchaseOrderStatus,
  purchaseOrderFormContent,
  purchaseOrdersContent,
} from '@/data/inventory'
import { pastOrderCostsContent, poCurrencyContent } from '@/data/purchasing'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText, focusField } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import CostSummaryCard from './cost-summary-card'
import CurrencyCard from './currency-card'
import DestinationCard from './destination-card'
import EmailPoDialog, { type EmailPoRequest } from './email-po-dialog'
import {
  emptyPoForm,
  formProblem,
  fromPurchaseOrder,
  type LoadedPurchaseOrder,
  type PoForm,
  toInput,
} from './form-state'
import PoActions from './po-actions'
import PoLinesCard from './po-lines-card'
import PoNameCard from './po-name-card'
import ReceiveDialog from './receive-dialog'
import ShipmentLinkCard from './shipment-link-card'
import SoldOrdersCostDialog from './sold-orders-cost-dialog'
import SupplierCard from './supplier-card'

type PurchaseOrderFormProps = {
  po: LoadedPurchaseOrder | null
  locations: StoreLocation[]
  /** Charges and landed cost of the saved order (and its shipment); null while creating. */
  costs: CostPreview | null
  /** Bills can be read with AI (Settings → AI, and this member's role). */
  aiReading: boolean
}

type Dialog = 'receive' | 'close' | 'cancel' | 'delete' | 'email' | 'soldCost' | null

const LIST = routes.stock.purchaseOrders()

function initialForm(po: LoadedPurchaseOrder | null, locations: StoreLocation[]): PoForm {
  if (po) return fromPurchaseOrder(po)
  const home = locations.find((l) => l.fulfilsOnlineOrders) ?? locations[0]
  return emptyPoForm(home?.id ?? '')
}

const isFinished = (status: PurchaseOrderStatus | null | undefined) => status === 'cancelled'

/** The goods are in: products and quantities are fixed, prices can still be corrected. */
const hasArrived = (status: PurchaseOrderStatus | null | undefined) =>
  status === 'received' || status === 'closed'

const isPurchaseCurrency = (c: string): c is PurchaseCurrency =>
  (PURCHASE_CURRENCY_CODES as string[]).includes(c)

/** Create or edit a purchase order, add its charges, then order, receive, close or cancel it. */
export default function PurchaseOrderForm({
  po,
  locations,
  costs,
  aiReading,
}: PurchaseOrderFormProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(purchaseOrderFormContent)
  const listCopy = useCopy(purchaseOrdersContent)
  const fmt = useFormat()
  const currencyCopy = useCopy(poCurrencyContent)
  const [form, setForm] = useState<PoForm>(() => initialForm(po, locations))
  const [saved, setSaved] = useState(() => JSON.stringify(initialForm(po, locations)))
  const [busy, setBusy] = useState(false)
  const pastCopy = useCopy(pastOrderCostsContent)
  const [pastOrders, setPastOrders] = useState(false)
  /** Save, Mark as ordered or Reopen, whichever was pressed, so only its button spins while `busy`. */
  const [pending, setPending] = useState<'save' | 'markOrdered' | 'reopen' | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)

  // Helpers
  const message = (err: unknown) => errorText(err, copy.saveFailed)

  const patch = (next: Partial<PoForm>) => setForm((f) => ({ ...f, ...next }))

  /**
   * Saves the form; returns the order id, or null when it is not valid yet. With
   * `order` the draft is also sent to the supplier in the same request, so a failure
   * leaves nothing half done and a retry cannot create a second draft.
   */
  const persist = async (order = false): Promise<string | null> => {
    if (form.supplierName.trim() === '') {
      toast.error(copy.needSupplier)
      focusField('po-supplier')
      return null
    }
    const problem = formProblem(form)
    if (problem) {
      toast.error(problem === 'rate' ? currencyCopy.badRate : currencyCopy.badPrice)
      return null
    }
    const id = await api.purchaseOrders.save(toInput(form, po?.id, order))
    setSaved(JSON.stringify(form))
    return id
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      toast.error(message(err))
    } finally {
      setBusy(false)
    }
  }

  /** Saves unsaved edits first so the PDF matches the screen; false when the form is not valid. */
  const saveFirst = async () =>
    JSON.stringify(form) === saved || isFinished(po?.status) || (await persist()) !== null

  const reopen = (id: string) =>
    po ? router.refresh() : router.replace(routes.stock.purchaseOrder(id))

  const act = (call: (id: string) => Promise<unknown>, done: string) =>
    run(async () => {
      if (!po) return
      await call(po.id)
      toast.success(done)
      router.refresh()
    })

  // Event handlers
  const handleSave = () => {
    setPending('save')
    return run(async () => {
      // Only "Also update the cost on orders already sold" ticked: nothing to save first.
      const unchanged = po !== null && JSON.stringify(form) === saved
      const id = po && unchanged ? po.id : await persist()
      if (!id) return
      if (!unchanged) toast.success(po ? copy.saved : copy.created)
      if (pastOrders) await updatePastOrders({ purchaseOrderId: id }, pastCopy)
      setPastOrders(false)
      reopen(id)
    })
  }

  const handleMarkOrdered = () => {
    setPending('markOrdered')
    return run(async () => {
      if (form.lines.length === 0) {
        toast.error(copy.needLines)
        return
      }
      const id = await persist(true)
      if (!id) return
      toast.success(copy.ordered)
      reopen(id)
    })
  }

  const handlePickSupplier = (s: PickedSupplier) => {
    const draft = !po || po.status === 'draft'
    const currency = draft && isPurchaseCurrency(s.currency) ? s.currency : form.currency
    patch({
      supplierId: s.id,
      supplierName: s.name,
      supplierEmail: s.email ?? '',
      supplierPhone: s.phone ?? '',
      currency,
      fxRate: currency === form.currency ? form.fxRate : currency === 'INR' ? '1' : '',
    })
  }

  const handleClose = () => act((id) => api.purchaseOrders.close({ id }), copy.closed)
  const handleCancel = () => act((id) => api.purchaseOrders.cancel({ id }), copy.cancelled)
  const handleReopen = () => {
    setPending('reopen')
    return act((id) => api.purchaseOrders.reopen({ id }), copy.reopened)
  }

  const handleDelete = () =>
    run(async () => {
      if (!po) return
      await api.purchaseOrders.delete({ id: po.id })
      toast.success(copy.deleted)
      router.push(LIST)
    })

  const handleDiscard = () => {
    setForm(JSON.parse(saved) as PoForm)
    setPastOrders(false)
  }

  const handlePdf = (mode: 'open' | 'download') =>
    run(async () => {
      if (!po || !(await saveFirst())) return
      saveFile(await api.purchaseOrders.pdf({ id: po.id }), mode)
    })

  /* "Duplicate" (#1060): a new draft with this order's supplier and lines, opened at once. */
  const handleDuplicate = async () => {
    if (!po) return
    setBusy(true)
    try {
      const id = await api.purchaseOrders.duplicate({ id: po.id })
      toast.success(copy.duplicated)
      router.push(routes.stock.purchaseOrder(id))
    } catch (err) {
      toast.error(errorText(err, copy.duplicateFailed))
    } finally {
      setBusy(false)
    }
  }

  const handleEmail = (request: EmailPoRequest) =>
    run(async () => {
      if (!po || !(await saveFirst())) return
      const r = await api.purchaseOrders.email({ id: po.id, ...request })
      toast.success(r.markedOrdered ? copy.email.sentOrdered(r.to) : copy.email.sent(r.to))
      setDialog(null)
      router.refresh()
    })

  // Render logic
  const status = po?.status ?? null
  const finished = isFinished(status)
  const draft = status === null || status === 'draft'
  const arrivedAll = hasArrived(status)
  const weights = Object.fromEntries((po?.lines ?? []).map((l) => [l.variantId, l.weightGrams]))
  const shipmentNumber = !draft && !arrivedAll ? (po?.shipment?.number ?? null) : null
  /* On a shipment, lines stay editable until goods start arriving (#1059). */
  const shipmentLocked =
    shipmentNumber !== null && (po?.lines ?? []).some((l) => l.received + l.rejected > 0)
  const notice = finished
    ? copy.locked
    : arrivedAll
      ? copy.correctOnly
      : shipmentNumber !== null
        ? shipmentLocked
          ? copy.inShipment(shipmentNumber)
          : copy.inShipmentEditable(shipmentNumber)
        : draft
          ? null
          : copy.headerOnly
  const dirty = JSON.stringify(form) !== saved
  const nothingArrived = (po?.lines ?? []).every((l) => l.received + l.rejected === 0)
  const outstanding = (po?.lines ?? []).some((l) => remainingOf(l) > 0)
  const units = (po?.lines ?? []).reduce((n, l) => n + l.quantity, 0)
  const received = (po?.lines ?? []).reduce((n, l) => n + l.received, 0)
  const summary = po
    ? [
        po.supplierName,
        po.orderedAt
          ? copy.orderedOn(fmt.pattern(po.orderedAt, { day: 'numeric', month: 'short' }))
          : null,
        units > 0 ? copy.unitsReceived(listCopy.receivedOf(received, units)) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined

  return (
    <ProoflyDetailPage
      header={
        <>
          <PageHeader
            title={
              po
                ? po.name
                  ? copy.named(po.number, po.name)
                  : copy.title(po.number)
                : copy.newTitle
            }
            summary={summary}
            lead={{ kind: 'icon', node: <Package aria-hidden="true" /> }}
            badges={
              status ? <StatusLabel kind="purchaseOrder" value={status} variant="soft" /> : null
            }
            back={{ label: copy.back, href: LIST }}
            actions={
              <PoActions
                status={status}
                busy={busy}
                pending={busy ? pending : null}
                cancellable={status === 'ordered' && nothingArrived}
                reopenable={status === 'cancelled' || (status === 'closed' && outstanding)}
                onSave={handleSave}
                onMarkOrdered={handleMarkOrdered}
                onReceive={() => setDialog('receive')}
                onClose={() => setDialog('close')}
                onCancel={() => setDialog('cancel')}
                onReopen={handleReopen}
                onDelete={() => setDialog('delete')}
                onPrint={() => handlePdf('open')}
                onDownload={() => handlePdf('download')}
                onEmail={() => setDialog('email')}
                onDuplicate={handleDuplicate}
                onUseCost={() => setDialog('soldCost')}
              />
            }
          />
          {notice ? <NoticeBar>{notice}</NoticeBar> : null}
        </>
      }
      main={
        <>
          <SupplierCard
            supplierId={form.supplierId}
            name={form.supplierName}
            email={form.supplierEmail}
            phone={form.supplierPhone}
            disabled={finished}
            onChange={patch}
            onPick={handlePickSupplier}
          />
          <PoLinesCard
            lines={form.lines}
            currency={form.currency}
            locked={finished || arrivedAll || shipmentLocked}
            pricesLocked={finished || shipmentLocked}
            hsnLocked={finished}
            showReceived={!draft}
            purchaseOrderId={po?.id ?? null}
            weights={weights}
            onChange={(lines) => patch({ lines })}
          />
          <ChargesCard
            costs={costs}
            owner={po ? { purchaseOrderId: po.id } : null}
            editable={po !== null && status !== 'cancelled'}
            shipmentNumber={po?.shipment?.number ?? null}
            onChanged={() => router.refresh()}
          />
          {po && costs ? <LandedCostCard costs={costs} purchaseOrderId={po.id} /> : null}
          <DocumentsCard
            owner={po ? { purchaseOrderId: po.id } : null}
            aiReading={aiReading}
            onApplied={() => router.refresh()}
          />
        </>
      }
      side={
        <>
          <PoNameCard value={form.name} disabled={finished} onChange={(name) => patch({ name })} />
          <DestinationCard
            locations={locations}
            locationId={form.locationId}
            expectedAt={form.expectedAt}
            locationLocked={!draft}
            disabled={finished}
            onChange={patch}
          />
          <CurrencyCard
            currency={form.currency}
            fxRate={form.fxRate}
            currencyLocked={!draft}
            disabled={finished}
            onChange={patch}
          />
          {po ? <ShipmentLinkCard shipment={po.shipment} /> : null}
          <CostSummaryCard
            form={form}
            chargesPaise={po?.totals.chargesPaise ?? 0}
            pastOrders={
              po && !draft && !finished
                ? { checked: pastOrders, onCheckedChange: setPastOrders }
                : undefined
            }
          />
          <NotesCard
            id="po-note"
            heading={copy.notes.heading}
            placeholder={copy.notes.placeholder}
            value={form.note}
            disabled={finished}
            onChange={(note) => patch({ note })}
          />
        </>
      }
    >
      <SaveBar
        open={(dirty || pastOrders) && po !== null && !finished}
        message={copy.unsaved}
        saveLabel={busy ? copy.saving : copy.save}
        discardLabel={copy.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      {po ? (
        <ReceiveDialog
          po={po}
          costs={costs}
          open={dialog === 'receive'}
          onOpenChange={(open) => setDialog(open ? 'receive' : null)}
          onReceived={() => router.refresh()}
        />
      ) : null}
      {po ? (
        <SoldOrdersCostDialog
          purchaseOrderId={po.id}
          open={dialog === 'soldCost'}
          onOpenChange={(open) => setDialog(open ? 'soldCost' : null)}
          onDone={() => router.refresh()}
        />
      ) : null}
      {po ? (
        <EmailPoDialog
          open={dialog === 'email'}
          onOpenChange={(open) => setDialog(open ? 'email' : null)}
          defaultTo={form.supplierEmail}
          draft={status === 'draft'}
          busy={busy}
          onSend={handleEmail}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'close'}
        onOpenChange={(open) => setDialog(open ? 'close' : null)}
        title={copy.confirmClose.title}
        body={copy.confirmClose.body}
        confirmLabel={copy.confirmClose.confirm}
        cancelLabel={copy.confirmClose.cancel}
        tone="default"
        onConfirm={handleClose}
      />
      <ConfirmDialog
        tone="destructive"
        open={dialog === 'cancel'}
        onOpenChange={(open) => setDialog(open ? 'cancel' : null)}
        title={copy.confirmCancel.title}
        body={copy.confirmCancel.body}
        confirmLabel={copy.confirmCancel.confirm}
        cancelLabel={copy.confirmCancel.cancel}
        onConfirm={handleCancel}
      />
      <ConfirmDialog
        tone="destructive"
        open={dialog === 'delete'}
        onOpenChange={(open) => setDialog(open ? 'delete' : null)}
        title={copy.confirmDelete.title}
        body={copy.confirmDelete.body}
        confirmLabel={copy.confirmDelete.confirm}
        cancelLabel={copy.confirmDelete.cancel}
        onConfirm={handleDelete}
      />
    </ProoflyDetailPage>
  )
}
