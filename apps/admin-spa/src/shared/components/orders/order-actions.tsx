'use client'

import { ChevronLeftIcon, ChevronRightIcon, Pencil, Printer, RotateCcw } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu, { type ActionItem } from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import { orderActionsMenuContent } from '@/data/order-actions-menu'
import { orderDetailContent } from '@/data/order-detail'
import { orderEditContent } from '@/data/order-edit'
import {
  type OrderFulfillmentStatus,
  type OrderMark,
  type OrderPaymentStatus,
  type OrderStatus,
  ordersContent,
} from '@/data/orders'
import { useCopy } from '@/hooks/use-copy'
import { ORDER_MENU_CLASS, orderActionItems } from '@/lib/order-action-menu'
import { type MoveFacts, nextOrderMove, orderUndos } from '@/lib/order-next-move'
import { routes } from '@/lib/routes'
import AddTrackingDialog, { type AddTrackingTarget } from './add-tracking-dialog'
import MarkImportedPaidDialog from './mark-imported-paid-dialog'
import ShipmentChoicePicker, { type ShipmentChoice } from './shipment-choice'
import type { ReplacementActions } from './use-order-replacement'

type OrderActionsProps = {
  status: OrderStatus
  paymentStatus: OrderPaymentStatus
  fulfillmentStatus: OrderFulfillmentStatus
  canRefund: boolean
  /** Cash on delivery, a hold and the member's packing grant: which forward move is offered. */
  moveFacts?: MoveFacts | undefined
  /** Units the lines read packed: Mark as unfulfilled also shows when the status disagrees. */
  packedUnits?: number | undefined
  busy: boolean
  onMove: (to: OrderMark) => void
  onRefund: () => void
  /** Present while a deposit pre-order's balance is owed: "Request balance". */
  onRequestBalance?: (() => void) | undefined
  /** Present while the order is ready to ship (open, to pack, paid or COD): "Create shipment". */
  onShip?: (() => void) | undefined
  /** Cancels the booked courier shipment (asks first); undefined when there is none to cancel. */
  onCancelShipment?: ((shipmentId?: string) => void) | undefined
  /** Two or more live labels: Cancel shipment asks which one (newest first). */
  shipmentChoices?: readonly ShipmentChoice[] | undefined
  /** Picked up, courier takes an RTO over its API: "Return to sender (RTO)" (asks first). */
  onReturnToSender?: (() => void) | undefined
  /** Why the booked shipment can no longer be cancelled here; shown instead of asking. */
  cancelShipmentBlocked?: string | undefined
  /**
   * The live courier label's link (the shipment card's Print label): "Print label". Present
   * means a label is live, so Mark as unfulfilled is not offered (the API refuses it until
   * Cancel shipment; owner, 12 Dec 2026).
   */
  labelHref?: string | undefined
  /** Nudges the customer about an unmatched UPI or bank transfer. */
  onSendReminder?: (() => void) | undefined
  /** "Send order link": the customer's link to their order page; undefined hides it. */
  onSendOrderLink?: (() => void) | undefined
  /** "Resend order confirmation": opens its "Review email" step. */
  onResendConfirmation?: (() => void) | undefined
  /** "Ask to pay online": an unpaid cash on delivery order's shopper gets a payment link. */
  onAskPayOnline?: (() => void) | undefined
  /** "View order status page": the shopper's own page for this order, in a new tab. */
  onViewStatusPage?: (() => void) | undefined
  /** Undo a "Mark as delivered" pressed by mistake; shown only on a delivered order. */
  onMarkNotDelivered?: (() => void) | undefined
  /** Packed items back to To ship when no courier booking is live (a label cancelled earlier). */
  onMarkNotShipped?: (() => void) | undefined
  /** "Add tracking": a packed parcel with no shipment (Shipped yourself, no number); undefined hides it. */
  addTracking?: AddTrackingTarget | undefined
  /** "Restore order": a cancelled order back to open; shown only on a cancelled order. */
  onRestore?: (() => void) | undefined
  /** Starts a new draft from this order ("Duplicate order"); undefined hides it. */
  onDuplicate?: (() => void) | undefined
  /** "Mark as replacement", or Edit and Remove once linked; imported orders too. */
  replacement?: ReplacementActions | undefined
  /** "Archive order": off the working tabs; undefined hides it (no right, or already archived). */
  onArchive?: (() => void) | undefined
  /** Opens "Cancel order" (reason, restock, notify, refund); undefined once it cannot be cancelled. */
  onCancel?: (() => void) | undefined
  /** Opens "Delete order": only on a cancelled, archived or test order, for the owner. */
  onDelete?: (() => void) | undefined
  /** Opens "Hold fulfilment" (#1011); undefined when it cannot be held (or already is). */
  onHold?: (() => void) | undefined
  /** Opens the order edit page; undefined when the order cannot be edited. */
  onEdit?: (() => void) | undefined
  /** Where the order's invoices are on the page ("View invoices"); undefined hides it. */
  invoicesHref?: string | undefined
  /** The print view of this order's packing slip (Settings › Printed documents). */
  printHref: string
  /** The order's number, for "Copy order number". */
  orderNumber?: number | undefined
  /** The customer's email, for "Orders from this customer". */
  customerEmail?: string | null | undefined
  /** Installed apps' actions, grouped under each app (`useOrderAppActions`). */
  appItems?: readonly ActionItem[]
  /** More actions opened: the page asks again for app states still unknown. */
  onMenuOpen?: (() => void) | undefined
  /** Imported history: only printing and stepping between orders. */
  readOnly?: boolean
  /** An imported order the old platform left unpaid: "Mark as paid" records the rest by hand. */
  importedPaid?: { orderId: string; duePaise: number; onDone: () => void } | undefined
  previousId?: string | undefined
  nextId?: string | undefined
}

export default function OrderActions({
  status,
  paymentStatus,
  fulfillmentStatus,
  canRefund,
  moveFacts,
  packedUnits,
  busy,
  onMove,
  onRefund,
  onRequestBalance,
  onShip,
  onCancelShipment,
  shipmentChoices = [],
  onReturnToSender,
  cancelShipmentBlocked,
  labelHref,
  onSendReminder,
  onSendOrderLink,
  onResendConfirmation,
  onAskPayOnline,
  onViewStatusPage,
  onMarkNotDelivered,
  onMarkNotShipped,
  addTracking,
  onRestore,
  onDuplicate,
  replacement = {},
  onArchive,
  onCancel,
  onDelete,
  onHold,
  onEdit,
  invoicesHref,
  printHref,
  orderNumber,
  customerEmail,
  appItems = [],
  onMenuOpen,
  readOnly = false,
  importedPaid,
  previousId,
  nextId,
}: OrderActionsProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const list = useCopy(ordersContent)
  const editCopy = useCopy(orderEditContent)
  const menu = useCopy(orderActionsMenuContent)
  const [confirm, setConfirm] = useState<'cancelShipment' | 'rto' | null>(null)
  const [pickedShipment, setPickedShipment] = useState<string | null>(null)
  const [addingTracking, setAddingTracking] = useState(false)
  const [markingPaid, setMarkingPaid] = useState(false)

  // Event handlers
  const handleCopyNumber = async () => {
    if (orderNumber === undefined) return
    await navigator.clipboard.writeText(`#${orderNumber}`).catch(() => undefined)
    toast.success(list.row.numberCopied)
  }

  // Render logic
  const choosing = shipmentChoices.length > 1
  const move = readOnly
    ? undefined
    : nextOrderMove(status, paymentStatus, fulfillmentStatus, moveFacts)
  const undos = orderUndos({
    status,
    fulfillmentStatus,
    packedUnits,
    liveLabel: Boolean(labelHref),
  })
  /* The Next step card owns the main action; the menu keeps the same move for when it is not shown. */
  const refundable = !readOnly && canRefund
  const moveTo = (to: OrderMark) => move === to && { disabled: busy, onSelect: () => onMove(to) }

  /* Figma "Orders / Order detail" header: previous / next order arrows, Edit, Refund, Print and
     "More actions" (outline, the shared order menu); the main action lives in the Next step
     card. */
  return (
    <div className="flex items-center gap-2 print:hidden">
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={copy.previous}
          disabled={!previousId}
          nativeButton={!previousId}
          render={previousId ? <Link href={`/orders/${previousId}`} /> : undefined}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={copy.next}
          disabled={!nextId}
          nativeButton={!nextId}
          render={nextId ? <Link href={`/orders/${nextId}`} /> : undefined}
        >
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
      {onEdit ? (
        <Button variant="outline" title={editCopy.action} disabled={busy} onClick={onEdit}>
          <Pencil aria-hidden="true" />
          {editCopy.short}
        </Button>
      ) : null}
      {refundable ? (
        <Button variant="outline" disabled={busy} onClick={onRefund}>
          <RotateCcw aria-hidden="true" />
          {copy.actions.refund}
        </Button>
      ) : null}
      <Button
        variant="outline"
        title={copy.actions.print}
        onClick={() => window.open(printHref, '_blank', 'noopener')}
      >
        <Printer aria-hidden="true" />
        {copy.actions.printShort}
      </Button>
      <ActionMenu
        label={copy.actions.more}
        trigger="button"
        compact
        contentClassName={ORDER_MENU_CLASS}
        onOpenChange={(open) => open && onMenuOpen?.()}
        items={orderActionItems(
          menu.labels,
          {
            viewStatusPage: onViewStatusPage && { onSelect: onViewStatusPage },
            copyNumber: orderNumber !== undefined && { onSelect: handleCopyNumber },
            sameCustomer: Boolean(customerEmail) && {
              href: `${routes.orders.list()}?query=${encodeURIComponent(customerEmail ?? '')}`,
            },
            createShipment: onShip && !readOnly && { disabled: busy, onSelect: onShip },
            markFulfilled: moveTo('fulfilled'),
            markDelivered: moveTo('delivered'),
            hold: onHold && !readOnly && { disabled: busy, onSelect: onHold },
            printLabel: labelHref && !readOnly && { href: labelHref, newTab: true },
            markNotShipped: onMarkNotShipped &&
              undos.unfulfil &&
              !readOnly && { disabled: busy, onSelect: onMarkNotShipped },
            addTracking: addTracking &&
              !readOnly && { disabled: busy, onSelect: () => setAddingTracking(true) },
            markNotDelivered: onMarkNotDelivered &&
              undos.undeliver &&
              !readOnly && { disabled: busy, onSelect: onMarkNotDelivered },
            cancelShipment: onCancelShipment &&
              !readOnly && {
                disabled: busy,
                onSelect: () =>
                  cancelShipmentBlocked
                    ? toast.info(cancelShipmentBlocked)
                    : setConfirm('cancelShipment'),
              },
            returnToSender: onReturnToSender &&
              !readOnly && { disabled: busy, onSelect: () => setConfirm('rto') },
            markPaid: importedPaid
              ? { disabled: busy, onSelect: () => setMarkingPaid(true) }
              : moveTo('paid'),
            sendOrderLink: onSendOrderLink &&
              !readOnly && { disabled: busy, onSelect: onSendOrderLink },
            resendConfirmation: onResendConfirmation &&
              !readOnly && { disabled: busy, onSelect: onResendConfirmation },
            sendReminder: onSendReminder &&
              !readOnly && { disabled: busy, onSelect: onSendReminder },
            askPayOnline: onAskPayOnline &&
              !readOnly && { disabled: busy, onSelect: onAskPayOnline },
            requestBalance: onRequestBalance &&
              !readOnly && { disabled: busy, onSelect: onRequestBalance },
            viewInvoices: invoicesHref && { href: invoicesHref },
            duplicate: onDuplicate && { disabled: busy, onSelect: onDuplicate },
            markReplacement: replacement.onMark && { onSelect: replacement.onMark },
            editReplacement: replacement.onEdit && { onSelect: replacement.onEdit },
            removeReplacement: replacement.onRemove && { onSelect: replacement.onRemove },
            archive: onArchive && { onSelect: onArchive },
            restore: onRestore &&
              undos.restore &&
              !readOnly && { disabled: busy, onSelect: onRestore },
            cancel: onCancel && { disabled: busy, onSelect: onCancel },
            deleteOrder: onDelete && { disabled: busy, onSelect: onDelete },
          },
          // Apps' actions show on imported orders too, as on the Orders list's row menu: each
          // action's own conditions decide (GST invoices bills imported orders as well).
          { apps: appItems, appsHeading: menu.apps, groupLabels: menu.groups },
        )}
      />

      <ConfirmDialog
        tone="destructive"
        open={confirm === 'cancelShipment'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={list.row.cancelShipmentTitle}
        body={choosing ? list.row.cancelShipmentWhichBody : list.row.cancelShipmentBody}
        confirmLabel={list.row.cancelShipmentConfirm}
        cancelLabel={list.row.keepShipment}
        onConfirm={() =>
          onCancelShipment?.(
            choosing ? (pickedShipment ?? shipmentChoices[0]?.id ?? undefined) : undefined,
          )
        }
      >
        {choosing ? (
          <ShipmentChoicePicker
            choices={shipmentChoices}
            value={pickedShipment ?? shipmentChoices[0]?.id ?? ''}
            onChange={setPickedShipment}
          />
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        tone="destructive"
        open={confirm === 'rto'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={list.row.rtoTitle}
        body={list.row.rtoBody}
        confirmLabel={list.row.rtoConfirm}
        cancelLabel={list.row.keepShipment}
        onConfirm={() => onReturnToSender?.()}
      />
      {importedPaid ? (
        <MarkImportedPaidDialog
          {...importedPaid}
          open={markingPaid}
          onOpenChange={setMarkingPaid}
        />
      ) : null}
      <AddTrackingDialog
        target={addingTracking ? (addTracking ?? null) : null}
        onClose={() => setAddingTracking(false)}
      />
    </div>
  )
}
