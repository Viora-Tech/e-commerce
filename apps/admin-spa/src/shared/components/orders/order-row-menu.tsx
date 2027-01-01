'use client'

import {
  canStaffCancel,
  confirmationResendBlock,
  orderDeletable,
} from '@commerce/core/order-edit-rules'
import { permissions } from '@commerce/core/permissions'
import { useState } from 'react'
import { toast } from 'sonner'
import RunAutomationDialog from '@/components/automations/records/run-automation-dialog'
import { useRunAutomation } from '@/components/automations/records/use-run-automation'
import TagInput from '@/components/fields/tag-input'
import type { ActionItem } from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import CancelOrderDialog from '@/components/orders/cancel-order-dialog'
import DeleteOrderDialog from '@/components/orders/delete-order-dialog'
import MarkDeliveredDialog from '@/components/orders/mark-delivered-dialog'
import type { OrderDetail } from '@/components/orders/order-detail-types'
import type { SendChannel } from '@/components/orders/reminder-channel-picker'
import SendMessageDialog, { type CustomMessage } from '@/components/orders/send-message-dialog'
import { useDuplicateOrder } from '@/components/orders/use-duplicate-order'
import RowMenu from '@/components/table/row-menu'
import { orderActionsMenuContent } from '@/data/order-actions-menu'
import { orderDetailContent } from '@/data/order-detail'
import { ordersContent } from '@/data/orders'
import { shipmentPanelContent } from '@/data/shipping'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { ORDER_MENU_CLASS, orderActionItems } from '@/lib/order-action-menu'
import {
  canRemindToPay,
  listCancelsShipment,
  listReturnsShipment,
  nextOrderMove,
  type OrderMove,
  orderUndos,
  rowLabelHoldsItems,
} from '@/lib/order-next-move'
import { routes } from '@/lib/routes'

type OrderRowMenuProps = {
  order: {
    id: string
    number: number
    status: string
    paymentStatus: string
    paymentMethod: string | null
    fulfillmentStatus: string | null
    tags: string[] | null
    /** The customer's email, for "Orders from this customer". */
    email?: string | null | undefined
    /** The order's phone: with WhatsApp connected, enough to resend the confirmation. */
    phone?: string | null | undefined
    /** Set while the order is archived (#1007): the menu offers Unarchive instead of Archive. */
    archivedAt?: string | Date | null
    /** The latest booking's courier status; a cancelled or finished one cannot be cancelled. */
    deliveryStatus?: string | null | undefined
    /** The latest booking has a courier label (not a tracking number typed by hand). */
    labelLive?: boolean | null | undefined
    /** The latest booking's live label link (the order page's Print label); null once it ends. */
    labelHref?: string | null | undefined
    /** The latest booking's courier takes Return to sender (RTO) after pickup (Delhivery). */
    courierReturns?: boolean | null | undefined
    /** Fulfilment held (#1011): nothing is packed or booked until it is released. */
    onHold?: boolean | null | undefined
    /** A read-only import: shipping, moves and cancel happen on its page, after taking it over. */
    importedFrom?: string | null
    /** Paid on a gateway's test keys: "Delete order" applies whatever its status. */
    isTest?: boolean | null | undefined
  }
  /** Installed apps' actions for this order; shown last under one "Apps" heading. */
  appItems: readonly ActionItem[]
  /** The Automations app is installed: "Run automation" first under Apps, as on the order page. */
  automations?: boolean
  /** The store's WhatsApp is connected: a phone-only order can get its confirmation again. */
  whatsapp?: boolean | undefined
  /** The menu opened: the list asks again for app states still unknown. */
  onOpen?: (() => void) | undefined
  /** Every tag used on the store's orders, offered while typing. */
  tagSuggestions: readonly string[]
  /** The list re-reads its rows after a change here. */
  onChanged: () => void
}

type Dialog =
  | 'cancelShipment'
  | 'rto'
  | 'addTags'
  | 'removeTags'
  | 'remind'
  | 'resend'
  | 'deliver'
  | 'delete'
  | null

const SHIPPABLE = ['unfulfilled', 'partially_fulfilled']
const PAID = ['paid', 'partially_paid']

/**
 * The ⋯ menu on an order row, built from the shared order menu (`lib/order-action-menu.ts`):
 * Open, Ship, Payment, Organise, the installed apps under one "Apps" heading, then Cancel. Each item shows only when it applies; cancel opens the
 * order page's own "Cancel order" (same call, same rules, same approval), cancel shipment asks
 * first, and the reminder opens the "Review email" step.
 */
export default function OrderRowMenu({
  order,
  appItems,
  automations = false,
  whatsapp = false,
  onOpen,
  tagSuggestions,
  onChanged,
}: OrderRowMenuProps) {
  // Hooks
  const router = useRouter()
  const detail = useCopy(orderDetailContent)
  const list = useCopy(ordersContent)
  const menu = useCopy(orderActionsMenuContent)
  const shipping = useCopy(shipmentPanelContent)
  const duplicateOrder = useDuplicateOrder()
  const automation = useRunAutomation('order', automations)
  const { hasPermission } = usePermissions()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [cancelling, setCancelling] = useState<OrderDetail | null>(null)
  const [tags, setTags] = useState<string[]>([])

  // Event handlers
  const handleMove = (to: OrderMove) => {
    // Packing asks for the courier and tracking: it happens on the order page's pack form.
    if (to === 'fulfilled') {
      router.push(`${routes.orders.detail(order.id)}?fulfil=1`)
      return
    }
    // As on the order page, "Mark as paid" asks how the money came in (cash, UPI, bank).
    if (to === 'paid') {
      router.push(`${routes.orders.detail(order.id)}?collect=1`)
      return
    }
    // "Mark as delivered" asks first, with Notify customer (owner, 11 Nov 2026).
    setDialog('deliver')
  }

  const handleSendReminder = async (custom: CustomMessage | undefined, channel?: SendChannel) => {
    try {
      await api.orders.sendPaymentReminder({ orderId: order.id, custom, channel })
      toast.success(detail.payment.transfer.sentToast)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  const handleResend = async (custom: CustomMessage | undefined) => {
    try {
      await api.orders.resendConfirmation({ id: order.id, custom })
      toast.success(detail.actions.confirmationResent)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  /* The order page's undo actions, the same calls and rules (the API refuses what cannot be
     undone and says why). */
  const handleUndo = async (call: () => Promise<unknown>, done: string) => {
    try {
      await call()
      toast.success(done)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  const handleCopyNumber = async () => {
    await navigator.clipboard.writeText(`#${order.number}`).catch(() => undefined)
    toast.success(list.row.numberCopied)
  }

  const handleReminderChat = () => {
    void api.orders.notePaymentReminderChat({ orderId: order.id }).then(onChanged, () => undefined)
  }

  // The row only has a summary: the dialog needs the full order (payments, refundable amount).
  const handleOpenCancel = async () => {
    try {
      const full = await api.orders.get({ id: order.id })
      if (full) setCancelling(full)
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  const handleCancelled = () => {
    setCancelling(null)
    onChanged()
  }

  const handleCancelShipment = async () => {
    try {
      const full = await api.orders.get({ id: order.id })
      const shipmentId = full?.shipment?.id
      if (!shipmentId) return void toast.error(list.row.noShipment)
      await api.orders.cancelShipment({ shipmentId })
      toast.success(shipping.cancelled)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  const handleReturnToSender = async () => {
    try {
      const full = await api.orders.get({ id: order.id })
      const shipmentId = full?.shipment?.id
      if (!shipmentId) return void toast.error(list.row.noShipment)
      await api.orders.sendBackShipment({ shipmentId })
      toast.success(list.row.rtoDone)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  const handleArchive = async (archived: boolean) => {
    try {
      await api.orders.archiveMany({ ids: [order.id], archived })
      toast.success(archived ? detail.archive.archived : detail.archive.unarchived)
      onChanged()
    } catch {
      toast.error(detail.archive.failed)
    }
  }

  const handleSaveTags = async () => {
    const lower = new Set(tags.map((t) => t.toLowerCase()))
    const next =
      dialog === 'addTags'
        ? [
            ...current,
            ...tags.filter((t) => !current.some((c) => c.toLowerCase() === t.toLowerCase())),
          ]
        : current.filter((t) => !lower.has(t.toLowerCase()))
    try {
      await api.orders.setTags({ id: order.id, tags: next })
      toast.success(list.row.tagsSaved)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, list.bulk.failed))
    }
  }

  const openTags = (kind: 'addTags' | 'removeTags') => {
    setTags([])
    setDialog(kind)
  }

  // Render logic
  // The order page asks to take an import over before shipping or cancelling it; the row menu
  // follows the same rule instead of offering those straight away (audit #47).
  const open = order.status === 'open' && !order.importedFrom
  const current = order.tags ?? []
  const fulfilment = order.fulfillmentStatus ?? 'unfulfilled'
  // A live courier label: Mark as unfulfilled waits for Cancel shipment (the API's rule).
  const undos = orderUndos({ ...order, liveLabel: rowLabelHoldsItems(order) })
  const canPack = hasPermission(permissions.ORDERS_FULFIL)
  // The order page's rule: a held order books nothing until the hold is released (#1011).
  const canShip =
    open &&
    canPack &&
    !order.onHold &&
    SHIPPABLE.includes(fulfilment) &&
    (PAID.includes(order.paymentStatus) || order.paymentMethod === 'cod')
  // Same rule as the order page: a courier label that is still live (not cancelled, delivered or
  // back). A tracking number typed by hand is undone with Mark as unfulfilled instead.
  const canCancelShipment = open && canPack && listCancelsShipment(order)
  // Picked up: Return to sender (RTO) only for a courier that takes one over its API.
  const canReturnToSender = open && canPack && listReturnsShipment(order)
  // The order page's rule (not shipped yet, or packed under a live label the cancel takes with
  // it) and grant, so both offer the same cancel.
  const cancellable =
    open &&
    (canStaffCancel({ importedFrom: null, status: order.status, fulfillmentStatus: fulfilment }) ||
      listCancelsShipment(order)) &&
    hasPermission(permissions.ORDERS_CANCEL)
  const move = order.importedFrom
    ? null
    : nextOrderMove(order.status, order.paymentStatus, order.fulfillmentStatus, {
        cod: order.paymentMethod === 'cod',
        held: Boolean(order.onHold),
        canPack,
      })
  const remindable = !order.importedFrom && canRemindToPay(order)
  // The order page's rule: placed, not cancelled, and reachable (12 Dec 2026).
  const resendable =
    !confirmationResendBlock(
      {
        status: order.status,
        importedFrom: order.importedFrom ?? null,
        email: order.email,
        phone: order.phone,
      },
      whatsapp,
    ) && hasPermission(permissions.ORDERS_WRITE)
  const moveTo = (to: OrderMove) => move === to && { onSelect: () => handleMove(to) }
  const detailHref = routes.orders.detail(order.id)

  const canArchive = hasPermission(permissions.ORDERS_WRITE)
  // The order page's rule: cancelled, archived or test, and the owner's grant (12 Dec 2026).
  const canDelete = orderDeletable(order) && hasPermission(permissions.ORDERS_DELETE)
  const tagging = dialog === 'addTags' || dialog === 'removeTags'

  return (
    <>
      <RowMenu
        compact
        contentClassName={ORDER_MENU_CLASS}
        onOpenChange={(o) => o && onOpen?.()}
        items={orderActionItems(
          menu.labels,
          {
            open: { href: detailHref },
            openNewTab: { href: detailHref, newTab: true },
            sameCustomer: Boolean(order.email) && {
              href: `${routes.orders.list()}?query=${encodeURIComponent(order.email ?? '')}`,
            },
            copyNumber: { onSelect: handleCopyNumber },
            createShipment: canShip && { href: routes.orders.ship(order.id) },
            markFulfilled: moveTo('fulfilled'),
            markDelivered: moveTo('delivered'),
            markNotShipped: undos.unfulfil &&
              canPack && {
                onSelect: () =>
                  handleUndo(
                    () => api.orders.markNotShipped({ id: order.id }),
                    detail.actions.markedNotShipped,
                  ),
              },
            markNotDelivered: undos.undeliver &&
              hasPermission(permissions.ORDERS_WRITE) && {
                onSelect: () =>
                  handleUndo(
                    () => api.orders.markNotDelivered({ id: order.id }),
                    detail.actions.markedNotDelivered,
                  ),
              },
            // The order page's Print label: only while the latest booking's label is live.
            printLabel: !order.importedFrom &&
              Boolean(order.labelHref) && { href: order.labelHref ?? '', newTab: true },
            cancelShipment: canCancelShipment && { onSelect: () => setDialog('cancelShipment') },
            returnToSender: canReturnToSender && { onSelect: () => setDialog('rto') },
            markPaid: moveTo('paid'),
            resendConfirmation: resendable && { onSelect: () => setDialog('resend') },
            sendReminder: remindable && { onSelect: () => setDialog('remind') },
            addTags: { onSelect: () => openTags('addTags') },
            removeTags: current.length > 0 && { onSelect: () => openTags('removeTags') },
            duplicate: duplicateOrder.allowed && {
              onSelect: () => duplicateOrder.duplicate(order.id),
            },
            // Archive works on imports and cancelled orders too, as on the order page (#6).
            archive: canArchive && !order.archivedAt && { onSelect: () => handleArchive(true) },
            unarchive: canArchive &&
              Boolean(order.archivedAt) && {
                onSelect: () => handleArchive(false),
              },
            restore: undos.restore &&
              hasPermission(permissions.ORDERS_CANCEL) && {
                onSelect: () =>
                  handleUndo(() => api.orders.restore({ id: order.id }), detail.actions.restored),
              },
            cancel: cancellable && { onSelect: handleOpenCancel },
            deleteOrder: canDelete && { onSelect: () => setDialog('delete') },
          },
          {
            apps: [...automation.items([order.id]), ...appItems],
            appsHeading: menu.apps,
            groupLabels: menu.groups,
          },
        )}
      />
      <RunAutomationDialog
        subjectType="order"
        ids={automation.target}
        onClose={automation.close}
        onDone={onChanged}
      />
      <MarkDeliveredDialog
        order={dialog === 'deliver' ? order : null}
        stopPropagation
        onClose={() => setDialog(null)}
        onDone={onChanged}
      />
      <DeleteOrderDialog
        order={dialog === 'delete' ? order : null}
        stopPropagation
        onClose={() => setDialog(null)}
        onDeleted={onChanged}
      />
      <CancelOrderDialog
        order={cancelling}
        stopPropagation
        onClose={() => setCancelling(null)}
        onDone={handleCancelled}
      />
      <ConfirmDialog
        tone="destructive"
        open={dialog === 'cancelShipment'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={list.row.cancelShipmentTitle}
        body={list.row.cancelShipmentBody}
        confirmLabel={list.row.cancelShipmentConfirm}
        cancelLabel={list.row.keepShipment}
        stopPropagation
        onConfirm={handleCancelShipment}
      />
      <ConfirmDialog
        tone="destructive"
        open={dialog === 'rto'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={list.row.rtoTitle}
        body={list.row.rtoBody}
        confirmLabel={list.row.rtoConfirm}
        cancelLabel={list.row.keepShipment}
        stopPropagation
        onConfirm={handleReturnToSender}
      />
      <ConfirmDialog
        open={tagging}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog === 'removeTags' ? list.row.removeTagsTitle : list.row.addTagsTitle}
        body={list.row.tagsBody}
        confirmLabel={list.row.tagsSave}
        cancelLabel={list.row.tagsCancel}
        tone="default"
        confirmDisabled={tags.length === 0}
        stopPropagation
        onConfirm={handleSaveTags}
      >
        <TagInput
          id={`order-tags-${order.id}`}
          tags={tags}
          suggestions={dialog === 'removeTags' ? current : tagSuggestions}
          onChange={setTags}
        />
      </ConfirmDialog>
      <SendMessageDialog
        orderId={dialog === 'remind' ? order.id : null}
        template="payment_reminder"
        stopPropagation
        onSend={handleSendReminder}
        chooseChannel={{ onChatOpened: handleReminderChat }}
        onClose={() => setDialog(null)}
      />
      <SendMessageDialog
        orderId={dialog === 'resend' ? order.id : null}
        template="order_placed"
        stopPropagation
        onSend={handleResend}
        onClose={() => setDialog(null)}
      />
    </>
  )
}
