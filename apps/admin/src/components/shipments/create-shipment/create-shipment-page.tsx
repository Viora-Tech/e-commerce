'use client'

import { PackageOpen, Truck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ChoiceField from '@/components/apps/gst-invoices/choice-field'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import EditOrderContactDialog from '@/components/orders/edit-order-contact-dialog'
import type { OrderDetail } from '@/components/orders/order-detail-types'
import TrackingFields, {
  EMPTY_TRACKING,
  type TrackingDraft,
  trackingPayload,
} from '@/components/orders/tracking-fields'
import StatusLabel from '@/components/status/status-label'
import { createShipmentContent } from '@/data/create-shipment'
import { shipmentDetailsContent } from '@/data/shipping'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import ShipmentDetailsLoader from '../shipment-details-loader'
import { bookShipment } from './book-shipment'
import BookedSideCard from './booked-side-card'
import CourierDrawer from './courier-drawer'
import CourierDrawerStatus from './courier-drawer-status'
import DoneStep, { type BookedShipment } from './done-step'
import {
  MANUAL,
  type PackageForm,
  packageFor,
  parsePackage,
  type ShipmentDraft,
} from './flow-state'
import { insuredRows } from './insured-rows'
import NoPickupLocationAlert, { missingPickupLocation } from './no-pickup-location-alert'
import PackageCard from './package-card'
import ParcelSerialsCard from './parcel-serials-card'
import { plannedDraft } from './partial-plan'
import { startingPickupPlan } from './pickup-plan'
import RouteCard from './route-card'
import SavedShipglobalNote, { useBookingErrorToast } from './saved-shipglobal-note'
import ShipPageSkeleton from './ship-page-skeleton'
import ShipPageUnavailable from './ship-page-unavailable'
import SummaryCard from './summary-card'
import { usePickupLine } from './use-pickup-line'
import { useShipQuote } from './use-ship-quote'
import { useShipmentScan } from './use-shipment-scan'
import { useSplitPlan } from './use-split-plan'

type Wallets = Awaited<ReturnType<typeof api.shipments.wallets>>

/** "None: my own courier" in the courier app picker (a select item cannot have an empty value). */
const NO_PANEL = 'none'

type CreateShipmentPageProps = {
  orderId: string
  /** Back link override; the order page unless opened from Shipments. */
  back?: { label: string; href: string }
  /** A courier's provider id to start on (a courier app's "Create shipment" order action). */
  courier?: string | undefined
  /** The parcel to start on (a Part 2 opened from Shipments or the order page). */
  parcel?: string | undefined
}

/**
 * Figma "Orders · Create shipment" (616:16737): one page for one order. Route, package and
 * courier on the left with live rates as the package changes; the summary and Book on the
 * right; once booked, the label and the pickup request take the summary's place.
 */
export default function CreateShipmentPage({
  orderId,
  back,
  courier,
  parcel: startParcel,
}: CreateShipmentPageProps) {
  // Hooks
  const content = useCopy(createShipmentContent)
  const detailsCopy = useCopy(shipmentDetailsContent)
  const fmt = useFormat()
  const showBookingError = useBookingErrorToast()
  const router = useRouter()
  const [draft, setDraft] = useState<ShipmentDraft | null>(null)
  const [failed, setFailed] = useState(false)
  const [parcelId, setParcelId] = useState<string | null>(null)
  const [form, setForm] = useState<PackageForm | null>(null)
  /** Partial shipment (Figma 916:10179): what ships now; the booking splits off the rest. */
  const partial = useSplitPlan(orderId)
  const scan = useShipmentScan(orderId, draft, parcelId, partial.shown)
  const {
    quote,
    pick,
    setPick,
    recheck,
    needsPackage,
    failed: quoteFailed,
    updating,
    waitingForSize,
  } = useShipQuote(draft && plannedDraft(draft, parcelId, partial.plan), parcelId, form, courier)
  const [pickup] = useState(() => startingPickupPlan())
  const [wallets, setWallets] = useState<Wallets>([])
  const [tracking, setTracking] = useState<TrackingDraft>(EMPTY_TRACKING)
  const [busy, setBusy] = useState(false)
  /** The Select courier drawer (Figma 898:7790). */
  const [drawer, setDrawer] = useState(false)
  /** Shipping insurance (the drawer's toggle); null follows what the shopper chose at checkout. */
  const [insuredChoice, setInsuredChoice] = useState<boolean | null>(null)
  /** The courier whose Ship now is booking. */
  const [shipping, setShipping] = useState<string | null>(null)
  /** The courier wallet that paid, when it reports a live balance (the Booked drawer's Wallet). */
  const [paidWallet, setPaidWallet] = useState<string | null>(null)
  /** Ship it yourself: the connected app the AWB was booked in, from its own panel. */
  const [panel, setPanel] = useState<string | null>(null)
  const [booked, setBooked] = useState<BookedShipment | null>(null)
  /* Delhivery refused the booking: no pickup location by the name sent (shown with the name). */
  const [missingPlace, setMissingPlace] = useState<string | null>(null)
  /* The full order, loaded when the merchant edits the delivery address from this page. */
  const [editing, setEditing] = useState<OrderDetail | null>(null)
  const [revision, setRevision] = useState(0)
  /** Bumped by Try again when the order did not load. */
  const [attempt, setAttempt] = useState(0)
  /* Bumped after a pickup from the Booked drawer: the shipment card reads the shipment again. */
  const [detailsRead, setDetailsRead] = useState(0)
  const pickupLine = usePickupLine(
    pick && pick !== MANUAL ? quote?.options.find((o) => o.optionKey === pick)?.providerId : null,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: `partial.start` only sets the plan; loading again on each render would loop
  useEffect(() => {
    if (attempt < 0) return
    let live = true
    api.shipments
      .prepare({ orderIds: [orderId] })
      .then((d) => {
        if (!live) return
        setDraft(d)
        const o = d.orders[0]
        const first = o?.parcels.find((p) => p.id === startParcel) ?? o?.parcels[0]
        /* After an address edit only the draft refreshes; the package the merchant typed stays. */
        if (o && first && revision === 0) {
          setParcelId(first.id)
          setForm(packageFor(o, partial.start(first), d))
        }
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [orderId, revision, startParcel, attempt])

  useEffect(() => {
    api.shipments
      .wallets()
      .then(setWallets)
      .catch(() => setWallets([]))
  }, [])

  // Event handlers
  const handleParcel = (id: string) => {
    const o = draft?.orders[0]
    const next = o?.parcels.find((p) => p.id === id)
    if (!draft || !o || !next) return
    setParcelId(next.id)
    scan.reset()
    setForm(packageFor(o, partial.start(next), draft))
  }
  const handlePickupPlace = (pickupLocationId: string | null) =>
    form && setForm({ ...form, pickupLocationId })
  /* Split, but booking failed: reload the parcel so a retry does not split twice. */
  const handleSplitKept = () => {
    toast.info(content.partial.splitKept)
    api.shipments.prepare({ orderIds: [orderId] }).then(
      (d) => {
        setDraft(d)
        const same = d.orders[0]?.parcels.find((p) => p.id === parcelId)
        if (same) partial.start(same)
        recheck()
      },
      () => setFailed(true),
    )
  }
  const handleRetry = () => {
    setFailed(false)
    setAttempt((n) => n + 1)
  }
  const handleEditCustomer = async () => {
    try {
      const full = await api.orders.get({ id: orderId })
      if (full) setEditing(full)
    } catch (err) {
      toast.error(errorText(err, String(err)))
    }
  }
  const handleCustomerSaved = () => {
    setEditing(null)
    setRevision((n) => n + 1)
    recheck()
  }
  const handleShipYourself = () => {
    setPick(MANUAL)
    setDrawer(true)
  }
  const handleShipNow = (optionKey: string) => {
    setPick(optionKey)
    void handleBook(optionKey)
  }
  const handleBook = async (optionKey?: string) => {
    if (!order || !parcel || !form || !parsed) return
    const key = optionKey ?? pick
    const chosen = quote?.options.find((o) => o.optionKey === key) ?? null
    /* A courier is only booked by its Ship now in the list (Figma 898:7790): Book shipment opens
       the list, and a row picked then closed with × is not a choice (owner, 24 Nov 2026). */
    if (key !== MANUAL && (!optionKey || !chosen || chosen.problem || !pricesCurrent)) {
      setDrawer(true)
      return
    }
    const typed = trackingPayload(tracking)
    if (key === MANUAL && (!typed.trackingNumber || !typed.courier)) {
      toast.error(content.courier.manualMissing)
      return
    }
    if (chosen?.needsTrackingNumber && !typed.trackingNumber) {
      toast.error(content.courier.counterNumber.help)
      return
    }
    if (scan.problem) return void toast.error(scan.problem)
    setBusy(true)
    setShipping(optionKey ?? null)
    setMissingPlace(null)
    let split = false
    try {
      split = await partial.split(parcel)
      const done = await bookShipment({
        order,
        parcel: shown,
        form,
        parsed,
        pick: key,
        courier: chosen,
        typed,
        panelProviderId: key === MANUAL ? panel : null,
        insured: key === MANUAL ? undefined : insured,
        courierLabel: chosen?.providerLabel,
        canPickup: draft?.couriers.find((c) => c.id === chosen?.providerId)?.hasPickup ?? false,
        // Booking only books (owner, 10 Nov 2026): the pickup is made on Shipments › Booked.
        pickup: { ...pickup, ask: false },
        pickupFailed: content.pickup.notSupported,
        serials: scan.payload(),
      })
      const priced = options?.find((o) => o.optionKey === key) ?? null
      const paid =
        key === MANUAL ? undefined : wallets.find((w) => w.provider === priced?.providerId)
      setBooked({
        ...done,
        facts: {
          orderNumber: order.orderNumber,
          customerName: order.customerName ?? null,
          deliveryBy: priced?.deliveryBy ?? null,
          chargedPaise: done.swappedFrom
            ? (done.chargePaise ?? null)
            : (priced?.pricePaise ?? null),
          // "+ insurance" only when a fee was known and added to this courier's price.
          insured: key !== MANUAL && insured && priced?.insurance != null,
          walletLabel: paid?.providerLabel ?? null,
          walletLeftPaise: null,
        },
      })
      setPaidWallet(paid?.supportsLiveBalance ? paid.provider : null)
      setDrawer(false)
      router.refresh()
    } catch (err) {
      const place = missingPickupLocation(err)
      if (place !== null) {
        setMissingPlace(place)
        setDrawer(false)
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } else showBookingError(err)
      if (split) handleSplitKept()
      else setRevision((n) => n + 1)
    } finally {
      setBusy(false)
      setShipping(null)
    }
  }

  // Early returns
  const order = draft?.orders[0]
  const parcel = order?.parcels.find((p) => p.id === parcelId) ?? order?.parcels[0]
  if (failed || (draft && (!order || order.blocked || !parcel || !form))) {
    return (
      <ShipPageUnavailable
        orderId={orderId}
        blocked={order?.blocked ?? null}
        onRetry={failed ? handleRetry : undefined}
      />
    )
  }
  // The route's own skeleton stays up until the draft arrives (no spinner in between).
  if (!draft || !order || !parcel || !form) return <ShipPageSkeleton />

  // Render logic
  const shown = partial.shown(parcel)
  const parsed = parsePackage(form)
  const page = content.page
  /* Settings › Shipping's default, or what the shopper paid for; the switch still wins. */
  const insured = insuredChoice ?? (quote?.checkout?.insured === true || draft.insureByDefault)
  // What the merchant pays: with insurance on, its fee and GST are in each price.
  const options = quote ? insuredRows(quote.options, insured) : null
  const chosen = options?.find((o) => o.optionKey === pick) ?? null
  const place = draft.pickupPlaces.find((p) => p.id === form.pickupLocationId)
  const units = shown.lines.reduce((n, l) => n + l.quantity, 0)
  const manual = pick === MANUAL
  const route = page.routeValue(place?.city ?? place?.name ?? '—', order.city ?? '—')
  /* A courier's price is only booked once it answers the package on screen. */
  const pricesCurrent = manual || (!updating && !waitingForSize)
  const canBook =
    parsed !== null && pricesCurrent && (manual || (chosen !== null && !chosen.problem))
  const serviceable = quote?.options.some((o) => o.problem === null) ?? false
  const wallet = manual ? null : wallets.find((w) => w.provider === chosen?.providerId)
  const walletNote =
    wallet && (wallet.supportsLiveBalance || wallet.fetchedAt)
      ? page.walletLeft(wallet.providerLabel, fmt.money(wallet.balancePaise))
      : null
  const paymentLine = order.paymentMode === 'cod' ? page.cod : null
  const charged = quote?.chargedWeightGrams
    ? `${fmt.number(Math.round(quote.chargedWeightGrams / 10) / 100)} kg`
    : ''
  const box = parsed?.dimensionsCm
    ? ` (${parsed.dimensionsCm.length} × ${parsed.dimensionsCm.width} × ${parsed.dimensionsCm.height} cm)`
    : ''
  const drawerSummary = content.drawer.summary(
    `#${order.orderNumber} · ${route}`,
    charged ? `${charged}${box}` : '',
    `${order.paymentMode === 'cod' ? page.codShort : page.prepaidShort} ${fmt.money(shown.valuePaise)}`,
  )
  const drawerStatus = (
    <CourierDrawerStatus
      quoted={quote !== null}
      noCourier={draft.couriers.length === 0}
      needsPackage={needsPackage}
      failed={quoteFailed}
      updating={updating}
      waitingForSize={waitingForSize}
      onRetry={recheck}
    />
  )

  return (
    <ProoflyDetailPage
      header={
        <PageHeader
          title={page.title}
          subtitle={page.subtitle(
            order.orderNumber,
            order.customerName ?? '',
            content.package.itemCount(units),
            paymentLine ?? '',
          )}
          back={
            back ?? { label: page.back(order.orderNumber), href: routes.orders.detail(orderId) }
          }
          lead={{ kind: 'icon', node: <Truck aria-hidden="true" /> }}
          size="sm"
          badges={
            <>
              <StatusLabel kind="orderPayment" value={order.paymentStatus} variant="soft" />
              <StatusLabel kind="fulfilment" value={order.fulfillmentStatus} variant="soft" />
            </>
          }
          actions={
            booked ? null : (
              <Button variant="outline" onClick={handleShipYourself}>
                <PackageOpen aria-hidden="true" />
                {content.courier.manual}
              </Button>
            )
          }
        />
      }
      main={
        booked ? (
          /* Booked: the editing cards give way to the shipment as it now stands, read-only. */
          <DataCard title={detailsCopy.heading}>
            {booked.shipmentId ? (
              <ShipmentDetailsLoader
                key={detailsRead}
                shipmentId={booked.shipmentId}
                onChanged={() => router.refresh()}
              />
            ) : (
              <DoneStep booked={booked} />
            )}
          </DataCard>
        ) : (
          <>
            {missingPlace !== null ? <NoPickupLocationAlert name={missingPlace} /> : null}
            <SavedShipglobalNote draft={draft} parcelId={parcel.id} />
            <RouteCard
              from={place}
              places={draft.pickupPlaces}
              order={order}
              serviceable={serviceable}
              onPickupChange={handlePickupPlace}
              onEditCustomer={() => void handleEditCustomer()}
            />
            {editing ? (
              <EditOrderContactDialog
                order={editing}
                open
                onClose={() => setEditing(null)}
                onSaved={handleCustomerSaved}
              />
            ) : null}
            <PackageCard
              draft={draft}
              order={order}
              parcel={parcel}
              form={form}
              onChange={setForm}
              onParcelChange={handleParcel}
              partial={partial}
              chargedGrams={quote?.chargedWeightGrams}
            />
            <ParcelSerialsCard scan={scan} />
            <CourierDrawer
              open={drawer}
              onOpenChange={setDrawer}
              summary={drawerSummary}
              rows={options}
              pick={pick}
              onPick={setPick}
              onShipNow={pricesCurrent ? handleShipNow : undefined}
              shippingKey={shipping}
              insured={insured}
              onInsured={setInsuredChoice}
              valueLabel={fmt.money(shown.valuePaise)}
              onRetry={draft.couriers.length > 0 ? recheck : undefined}
              status={drawerStatus}
              chargedGrams={quote?.chargedWeightGrams}
              parcel={parsed}
            >
              {manual ? (
                <div className="flex flex-col gap-3 rounded-lg border border-primary bg-primary-soft p-4">
                  <p className="font-medium text-ink-strong">{content.courier.manual}</p>
                  {draft.couriers.length > 0 ? (
                    <ChoiceField
                      id="panel-courier"
                      label={content.courier.panelLabel}
                      value={panel ?? NO_PANEL}
                      options={[
                        { value: NO_PANEL, label: content.courier.panelNone },
                        ...draft.couriers.map((c) => ({ value: c.id, label: c.label })),
                      ]}
                      onChange={(v) => setPanel(v === NO_PANEL ? null : v)}
                    />
                  ) : null}
                  <TrackingFields value={tracking} onChange={setTracking} />
                  <Button className="self-end" loading={busy} onClick={() => void handleBook()}>
                    {content.review.saveManual}
                  </Button>
                </div>
              ) : null}
            </CourierDrawer>
          </>
        )
      }
      side={
        booked ? (
          <BookedSideCard
            booked={booked}
            liveWalletProvider={paidWallet}
            onChange={setBooked}
            onPickup={() => {
              setDetailsRead((n) => n + 1)
              router.refresh()
            }}
          />
        ) : (
          <SummaryCard
            order={order}
            units={units}
            route={route}
            pkg={parsed}
            courier={manual ? null : chosen}
            chargedGrams={quote?.chargedWeightGrams}
            pickupLine={pickupLine}
            insured={insured}
            walletNote={walletNote}
            manual={manual}
            canBook={canBook}
            busy={busy}
            onBook={() => void handleBook()}
            onSelectCourier={() => setDrawer(true)}
          />
        )
      }
    />
  )
}
