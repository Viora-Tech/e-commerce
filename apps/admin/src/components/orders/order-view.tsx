'use client'

import {
  canEditOrder,
  canHoldFulfillment,
  canStaffCancel,
  confirmationResendBlock,
  orderDeletable,
} from '@commerce/core/order-edit-rules'
import { permissions } from '@commerce/core/permissions'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { type OrderActionGroup, readyToShip } from '@/apps/order-actions'
import RunAutomationDialog from '@/components/automations/records/run-automation-dialog'
import { useRunAutomation } from '@/components/automations/records/use-run-automation'
import MetafieldsCard from '@/components/metaobjects/metafields-card'
import { orderDetailContent } from '@/data/order-detail'
import { type OrderMark, ordersContent } from '@/data/orders'
import { shipmentDetailsContent, shipmentPanelContent } from '@/data/shipping'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import { addTrackingTarget } from './add-tracking-dialog'
import CancelOrderDialog from './cancel-order-dialog'
import CollectPaymentDialog from './collect-payment-dialog'
import DeleteOrderDialog from './delete-order-dialog'
import HoldFulfillmentDialog from './hold-fulfillment-dialog'
import ImportedOrderCard from './imported-order-card'
import LineItemsCard from './line-items-card'
import { liveLabels } from './live-labels'
import MarkDeliveredDialog from './mark-delivered-dialog'
import { openOrderStatusPage } from './open-status-page'
import OrderActions from './order-actions'
import OrderArchivedNotice from './order-archived-notice'
import {
  importedPaidAction,
  isOfflineMethod,
  type OrderDetail,
  type OrderPayment,
  paymentStatus,
  primaryPayment,
  refundedTotal,
  unfulfilledLines,
} from './order-detail-types'
import OrderHeader from './order-header'
import OrderHoldBanner from './order-hold-banner'
import OrderNextStep from './order-next-step'
import { nextStepKind } from './order-next-step-kind'
import OrderPageFrame from './order-page-frame'
import OrderReturnsCard from './order-returns-card'
import OrderSideColumn, { INVOICES_ANCHOR, INVOICES_APP } from './order-side-column'
import ParcelsCard from './parcels-card'
import PartlyShippedCard from './partly-shipped-card'
import PaymentCard from './payment-card'
import RefundDialog from './refund-dialog'
import ReplacementDialogs from './replacement-dialogs'
import SendMessageDialog from './send-message-dialog'
import ShipmentPanel from './shipment-panel'
import TimelineCard from './timeline-card'
import UnfulfilledCard from './unfulfilled-card'
import { useDuplicateOrder } from './use-duplicate-order'
import { useOrderAppActions } from './use-order-app-actions'
import { type ReviewedMessage, useOrderMessages } from './use-order-messages'
import { useOrderReplacement } from './use-order-replacement'
import { useOrderUndo } from './use-order-undo'

type OrderViewProps = {
  order: OrderDetail
  /** Installed apps that add a card to this page, by plugin id. */
  appCards?: string[]
  /** Installed apps' order actions for "More actions" (`api.apps.orderActions`). */
  appActions?: OrderActionGroup[]
  /** Back link override, e.g. to Shipments when the order was opened from there. */
  back?: { label: string; href: string }
  /** The store's WhatsApp is connected: a phone alone can get the confirmation again. */
  whatsapp?: boolean
}

/** On its way: Mark as delivered applies. */
const ON_ITS_WAY = new Set(['fulfilled', 'shipped', 'partially_delivered'])

export default function OrderView({
  order,
  appCards = [],
  appActions = [],
  back,
  whatsapp = false,
}: OrderViewProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const listCopy = useCopy(ordersContent)
  const shippingCopy = useCopy(shipmentPanelContent)
  const detailsCopy = useCopy(shipmentDetailsContent)
  const router = useRouter()
  /* `?fulfil=1` / `?collect=1`: the orders list's "Mark as fulfilled" opens the pack form here,
     and its "Mark as paid" asks how the money came in. */
  const asked = useSearchParams()
  const { hasPermission } = usePermissions()
  const apps = useOrderAppActions(appActions, () => router.refresh(), [order.id])
  const duplicateOrder = useDuplicateOrder()
  const automation = useRunAutomation('order', appCards.includes('automations'))
  const [busy, setBusy] = useState(false)
  const [refunding, setRefunding] = useState<OrderPayment | null>(null)
  const [fulfilling, setFulfilling] = useState(() => asked.get('fulfil') === '1')
  /** The hand-sent message whose "Review email" dialog is open. */
  const [reviewing, setReviewing] = useState<ReviewedMessage | null>(null)
  const [collecting, setCollecting] = useState(() => asked.get('collect') === '1')
  const [cancelling, setCancelling] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [holding, setHolding] = useState(false)
  const [delivering, setDelivering] = useState(false)
  const messages = useOrderMessages(order.id, setBusy, () => router.refresh())
  const undo = useOrderUndo(order.id, setBusy, () => router.refresh())
  const replacement = useOrderReplacement(order, hasPermission(permissions.ORDERS_WRITE))
  useEffect(() => {
    if (asked.get('fulfil') !== '1') return
    // Packed already (its booking was cancelled): book it again or type its tracking.
    if (unfulfilledLines(order).length === 0) {
      router.replace(routes.orders.ship(order.id))
      return
    }
    document.getElementById('fulfil-items')?.scrollIntoView({ block: 'start' })
  }, [asked, order, router])

  // Helpers
  const refresh = () => router.refresh()
  const openRefund = () => setRefunding(payment?.status === 'captured' ? payment : null)
  const closeAndRefresh = (close: () => void) => () => {
    close()
    refresh()
  }

  // Event handlers
  /* The next-step bar opens the Unfulfilled card in place; bring it into view. */
  const handleOpenFulfil = () => {
    // Packed, its booking cancelled (back in To ship): nothing to pack, so book or add tracking.
    if (unfulfilledLines(order).length === 0) {
      toast.info(copy.alreadyPacked)
      router.push(routes.orders.ship(order.id))
      return
    }
    setFulfilling(true)
    requestAnimationFrame(() =>
      document
        .getElementById('fulfil-items')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    )
  }

  const handleMove = async (to: OrderMark) => {
    // "Mark as paid" asks how the money came in, the same as Collect payment.
    if (to === 'paid' && canCollect) {
      setCollecting(true)
      return
    }
    // "Mark as fulfilled" asks for the courier and tracking number in the pack form.
    if (to === 'fulfilled' && !order.hold) {
      handleOpenFulfil()
      return
    }
    // "Mark as delivered" asks first, with Notify customer (owner, 11 Nov 2026).
    if (to === 'delivered') return void setDelivering(true)
    setBusy(true)
    try {
      await api.orders.setStatus({ id: order.id, status: to })
      toast.success(copy.moved(listCopy.marks[to].toLowerCase()))
      refresh()
    } catch (err) {
      toast.error(errorText(err, listCopy.bulk.failed))
    } finally {
      setBusy(false)
    }
  }
  const handleViewStatusPage = () => openOrderStatusPage(order.id, copy.actions.statusPageFailed)
  /** The merchant opened the reminder in their own WhatsApp: put it on the timeline. */
  const handleReminderChat = () => {
    void api.orders.notePaymentReminderChat({ orderId: order.id }).then(refresh, () => undefined)
  }
  /** Courier calls can fail; the message is the app's wording from the API, shown as a toast. */
  const handleCourier = async <T,>(run: () => Promise<T>, done: (result: T) => string) => {
    setBusy(true)
    try {
      toast.success(done(await run()))
      refresh()
    } catch (err) {
      toast.error(errorText(err, 'Courier request failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleShip = () => router.push(routes.orders.ship(order.id))
  const handleRefreshTracking = () =>
    shipmentId &&
    handleCourier(
      () => api.orders.refreshTracking({ shipmentId }),
      () => 'Tracking updated',
    )
  const handleCancelShipment = (picked?: string) => {
    const id = picked ?? shipmentId
    if (!id) return
    handleCourier(
      () => api.orders.cancelShipment({ shipmentId: id }),
      () => shippingCopy.cancelled,
    )
  }
  const handleReturnToSender = () =>
    shipmentId &&
    handleCourier(
      () => api.orders.sendBackShipment({ shipmentId }),
      () => listCopy.row.rtoDone,
    )

  // Render logic
  // #1012: "Ships from" leads only while a parcel waits on a transfer; archive works on imports too.
  const parcelsFirst = order.parcels.some((p) => p.needsTransfer && p.status === 'open')
  const payment = primaryPayment(order.payments)
  const pay = paymentStatus(payment, order.refunds)
  const remaining = refunding
    ? refunding.amountPaise - refundedTotal(order.refunds, refunding.id)
    : 0
  // Imported history is a record: nothing collected or packed; refunds and Mark as paid by hand.
  const readOnly = Boolean(order.importedFrom)
  const canRefund = order.payments.some(
    (p) => p.status === 'captured' && refundedTotal(order.refunds, p.id) < p.amountPaise,
  )
  const shipmentId = order.shipment?.id
  /* A label bought from a courier; a tracking number typed by hand has none and is undone
     with Mark as unfulfilled instead. */
  const liveShipment =
    Boolean(shipmentId && order.shipment?.labelUrl) &&
    order.shipment?.cancelBlock !== 'cancelled' &&
    order.shipment?.cancelBlock !== 'settled'
  /* Picked up (one live label): no Cancel shipment; Return to sender (RTO) when the courier takes
     one over its API, else the shipment card says to ask the courier (owner, 12 Dec 2026). */
  const pickedUp =
    liveShipment &&
    order.shipment?.cancelBlock === 'picked_up' &&
    liveLabels(order.partShipping).length <= 1
  const live = order.status !== 'cancelled' && !readOnly
  const owed = order.balance.balancePaise
  const canCollect = live && owed > 0
  const canFulfil = live && unfulfilledLines(order).length > 0
  const offline = isOfflineMethod(order.paymentMethod)
  // A deposit pre-order past its deposit, balance still owed: the customer can be asked for it.
  const balanceOwed =
    live &&
    order.checkoutPaidAt !== null &&
    !order.balancePaidAt &&
    (order.balanceDuePaise ?? 0) > 0
  // Both open the "Review email" dialog first; its Send runs the handler.
  const requestBalance = balanceOwed ? () => setReviewing('balance_request') : undefined
  // A transfer the merchant has not matched yet: the customer can be nudged.
  const sendReminder =
    live && !order.checkoutPaidAt && order.paymentMethod === 'manual'
      ? () => setReviewing('payment_reminder')
      : undefined
  // A placed order the customer can be reached on: its order page link can be sent.
  const sendOrderLink =
    live && (order.email || order.phone) ? () => setReviewing('order_link') : undefined
  // A placed order its customer can be reached on: the confirmation can go again (12 Dec 2026).
  const resendConfirmation =
    !confirmationResendBlock(order, whatsapp) && hasPermission(permissions.ORDERS_WRITE)
      ? () => setReviewing('order_placed')
      : undefined

  // An unpaid cash on delivery order nothing was packed for: its shopper can be asked to pay online.
  const askPayOnline =
    live &&
    order.status === 'open' &&
    !order.checkoutPaidAt &&
    order.paymentMethod === 'cod' &&
    order.fulfillmentStatus === 'unfulfilled' &&
    (order.email || order.phone) &&
    hasPermission(permissions.ORDERS_WRITE)
      ? () => setReviewing('cod_pay_online')
      : undefined

  const awaitingTransfer = live && !order.checkoutPaidAt && order.paymentMethod === 'manual'
  const stepKind = nextStepKind(order, { readOnly, canCollect, canFulfil, awaitingTransfer })
  const canFulfilOrders = hasPermission(permissions.ORDERS_FULFIL)
  // A held order books nothing (#1011): the banner's "Release hold" comes first.
  const canShip = !readOnly && !order.hold && readyToShip(order) && canFulfilOrders
  const canHold = !order.hold && canHoldFulfillment(order) && canFulfilOrders
  // An imported order still open can be cancelled too (the server takes it over first).
  // Packed under a live label: Cancel order cancels the label with it (owner, 11 Nov 2026).
  const labelCancels = order.status === 'open' && liveShipment && !order.shipment?.cancelBlock
  const canCancel =
    (canStaffCancel(order) || labelCancels) && hasPermission(permissions.ORDERS_CANCEL)
  const canEdit = canEditOrder(order) && hasPermission(permissions.ORDERS_WRITE)
  // Cancelled, archived or test, and the owner's grant (owner, 12 Dec 2026); imports too.
  const canDelete = orderDeletable(order) && hasPermission(permissions.ORDERS_DELETE)
  // Orders: edit. Archive and Mark as not delivered need it (the row menu checks the same).
  const canArchive = hasPermission(permissions.ORDERS_WRITE)
  const canCapture = live && hasPermission(permissions.ORDERS_REFUND)
  // The banner's main button is not repeated by the card right under it (Shopify review #4).
  const banner = order.archivedAt || order.hold ? null : stepKind
  const canDeliver =
    live && ON_ITS_WAY.has(order.fulfillmentStatus) && canFulfilOrders && banner !== 'transit'

  return (
    <OrderPageFrame
      header={
        <OrderHeader
          order={order}
          back={back}
          actions={(n) => (
            <OrderActions
              printHref={routes.orders.packingSlips([order.id])}
              status={order.status}
              paymentStatus={order.paymentStatus}
              fulfillmentStatus={order.fulfillmentStatus}
              canRefund={canRefund}
              moveFacts={{
                cod: order.paymentMethod === 'cod',
                held: Boolean(order.hold),
                canPack: canFulfilOrders,
              }}
              packedUnits={order.lines.reduce((n, l) => n + l.fulfilledQuantity, 0)}
              busy={busy || apps.busy}
              onMove={handleMove}
              onRefund={openRefund}
              onRequestBalance={requestBalance}
              onShip={canShip ? handleShip : undefined}
              /* Offered while a booking is live, as in the orders list; once the courier
                 no longer takes the cancel (picked up, on a manifest), it says why. */
              onCancelShipment={liveShipment && !pickedUp ? handleCancelShipment : undefined}
              onReturnToSender={
                pickedUp && order.shipment?.courierReturns ? handleReturnToSender : undefined
              }
              shipmentChoices={liveLabels(order.partShipping)}
              cancelShipmentBlocked={
                liveShipment && order.shipment?.cancelBlock
                  ? detailsCopy.blocked[order.shipment.cancelBlock]
                  : undefined
              }
              labelHref={(liveShipment && order.shipment?.labelUrl) || undefined}
              onSendReminder={sendReminder}
              onSendOrderLink={sendOrderLink}
              onResendConfirmation={resendConfirmation}
              onAskPayOnline={askPayOnline}
              onViewStatusPage={handleViewStatusPage}
              onMarkNotDelivered={canArchive ? undo.markNotDelivered : undefined}
              onMarkNotShipped={canFulfilOrders ? undo.markNotShipped : undefined}
              addTracking={addTrackingTarget(order, canFulfilOrders && !readOnly)}
              onRestore={hasPermission(permissions.ORDERS_CANCEL) ? undo.restore : undefined}
              onDuplicate={
                duplicateOrder.allowed && !readOnly
                  ? () => duplicateOrder.duplicate(order.id)
                  : undefined
              }
              onCancel={canCancel ? () => setCancelling(true) : undefined}
              onDelete={canDelete ? () => setDeleting(true) : undefined}
              onHold={canHold ? () => setHolding(true) : undefined}
              onEdit={canEdit ? () => router.push(routes.orders.edit(order.id)) : undefined}
              invoicesHref={appCards.includes(INVOICES_APP) ? `#${INVOICES_ANCHOR}` : undefined}
              orderNumber={order.number}
              customerEmail={order.email}
              replacement={replacement.actions}
              onArchive={canArchive && !order.archivedAt ? () => undo.archive(true) : undefined}
              appItems={[
                ...automation.items([order.id], { runsLink: true }),
                ...apps.items('detail', order, [order.id]),
              ]}
              onMenuOpen={apps.retryStates}
              readOnly={readOnly}
              importedPaid={importedPaidAction(order, canArchive, refresh)}
              previousId={n?.previous?.id}
              nextId={n?.next?.id}
            />
          )}
        />
      }
      // An archived order leads with its notice and shows no next step (#4).
      nextStep={
        order.archivedAt ? (
          <OrderArchivedNotice
            archivedAt={order.archivedAt}
            busy={busy}
            onUnarchive={canArchive ? () => undo.archive(false) : undefined}
          />
        ) : order.hold ? (
          <OrderHoldBanner
            orderId={order.id}
            hold={order.hold}
            canRelease={canFulfilOrders}
            onChanged={refresh}
          />
        ) : stepKind ? (
          <OrderNextStep
            order={order}
            kind={stepKind}
            busy={busy}
            onCollect={() => setCollecting(true)}
            onShip={handleShip}
            onFulfil={handleOpenFulfil}
            onDelivered={() => handleMove('delivered')}
            onSendReminder={sendReminder}
          />
        ) : null
      }
      main={
        <>
          <ImportedOrderCard
            order={order}
            canTakeOver={hasPermission(permissions.ORDERS_WRITE)}
            onChanged={refresh}
          />
          {readOnly ? null : (
            <UnfulfilledCard
              order={order}
              fulfilling={fulfilling}
              onFulfil={order.hold || banner === 'ship' ? undefined : () => setFulfilling(true)}
              onCancel={() => setFulfilling(false)}
              onDone={closeAndRefresh(() => setFulfilling(false))}
            />
          )}
          {readOnly || !parcelsFirst ? null : <ParcelsCard order={order} />}
          <LineItemsCard
            order={order}
            unfulfilledShown={!readOnly && order.status !== 'cancelled'}
            /* One parcel under a live courier label: the API refuses the line until Cancel
               shipment, so it is not offered. Parts are checked per parcel by the API. */
            onUnfulfilLine={
              canFulfilOrders && !readOnly && !(liveShipment && !order.partShipping)
                ? undo.markLineNotShipped
                : undefined
            }
            addTracking={addTrackingTarget(order, canFulfilOrders && !readOnly)}
            onDelivered={canDeliver ? () => handleMove('delivered') : undefined}
          />
          <PaymentCard
            order={order}
            payment={pay}
            editHref={canEdit ? routes.orders.edit(order.id) : undefined}
            onRefund={canRefund ? setRefunding : undefined}
            onCapture={canCapture ? (p: OrderPayment) => undo.capture(p.id) : undefined}
            onCollect={canCollect ? () => setCollecting(true) : undefined}
            onRequestBalance={requestBalance}
            onSendReminder={sendReminder}
            busy={busy}
          />
          {/* Parts: each part's progress (918:10852). One parcel: the Unfulfilled card's top line. */}
          {readOnly || parcelsFirst ? null : order.partShipping ? (
            <PartlyShippedCard order={order} canShip={canShip} onChanged={refresh} />
          ) : order.parcels.length > 1 ? (
            <ParcelsCard order={order} />
          ) : null}
          {/* No shipment yet: no empty card, the next step and More actions offer Create shipment. */}
          {readOnly || !order.shipment ? null : (
            <div id="order-shipment" className="scroll-mt-6">
              <ShipmentPanel
                orderStatus={order.status === 'open' ? order.fulfillmentStatus : order.status}
                shipment={order.shipment}
                busy={busy}
                onBook={handleShip}
                onRefresh={handleRefreshTracking}
                onChanged={refresh}
              />
            </div>
          )}
          <div id="order-returns" className="scroll-mt-6">
            {/* Keyed on the order's progress: it reads eligibility once, so marking the order
                delivered on this page has to load it again, or "Start a return" finds no card. */}
            <OrderReturnsCard
              key={`${order.status}:${order.fulfillmentStatus}`}
              orderId={order.id}
              readOnly={readOnly}
              expected={!readOnly && order.fulfillmentStatus !== 'unfulfilled'}
              onChanged={refresh}
            />
          </div>
          <MetafieldsCard ownerType="order" ownerId={order.id} hideWhenEmpty />
          <div id="order-timeline" className="scroll-mt-6">
            <TimelineCard order={order} onChanged={refresh} />
          </div>
        </>
      }
      side={
        <OrderSideColumn
          order={order}
          appCards={appCards}
          readOnly={readOnly}
          replacement={replacement}
          canRetry={!readOnly && hasPermission(permissions.ORDERS_WRITE)}
          showMargin={hasPermission(permissions.ANALYTICS_READ)}
          onChanged={refresh}
        />
      }
    >
      <RunAutomationDialog
        subjectType="order"
        ids={automation.target}
        onClose={automation.close}
        onDone={refresh}
      />
      <SendMessageDialog
        orderId={reviewing ? order.id : null}
        template={reviewing ?? 'payment_reminder'}
        onSend={messages.forTemplate(reviewing)}
        chooseChannel={
          reviewing === 'payment_reminder' ? { onChatOpened: handleReminderChat } : undefined
        }
        onClose={() => setReviewing(null)}
      />
      <ReplacementDialogs orderId={order.id} replacement={replacement} onDone={refresh} />
      <HoldFulfillmentDialog
        orderId={holding ? order.id : null}
        onClose={() => setHolding(false)}
        onDone={closeAndRefresh(() => setHolding(false))}
      />
      <MarkDeliveredDialog
        order={delivering ? order : null}
        onClose={() => setDelivering(false)}
        onDone={refresh}
      />
      <DeleteOrderDialog
        order={deleting ? order : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => router.push(routes.orders.list())}
      />
      <CancelOrderDialog
        order={cancelling ? order : null}
        onClose={() => setCancelling(false)}
        onDone={closeAndRefresh(() => setCancelling(false))}
      />
      <RefundDialog
        payment={refunding}
        remainingPaise={remaining}
        imported={readOnly}
        onClose={() => setRefunding(null)}
        onDone={closeAndRefresh(() => setRefunding(null))}
      />
      <CollectPaymentDialog
        order={collecting ? order : null}
        balancePaise={owed}
        gateway={!offline}
        payHref={`/orders/${order.id}`}
        onClose={() => setCollecting(false)}
        onDone={closeAndRefresh(() => setCollecting(false))}
      />
    </OrderPageFrame>
  )
}
