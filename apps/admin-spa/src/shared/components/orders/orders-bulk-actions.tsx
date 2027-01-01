'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import type { OrderActionGroup } from '@/apps/order-actions'
import { openFile } from '@/components/apps/gst-invoices/save-file'
import RunAutomationDialog from '@/components/automations/records/run-automation-dialog'
import { useRunAutomation } from '@/components/automations/records/use-run-automation'
import ActionMenu from '@/components/layout/action-menu'
import CreateShipmentDialog from '@/components/shipments/create-shipment/create-shipment-dialog'
import { COMPACT_BAR_BUTTON } from '@/components/table/resource-table/selection-bar'
import { orderActionsMenuContent } from '@/data/order-actions-menu'
import { orderAppActionsContent } from '@/data/order-app-actions'
import { type OrderMark, ordersContent } from '@/data/orders'
import { ordersBulkContent } from '@/data/orders-bulk'
import { BULK_EDIT_IDS_KEY } from '@/data/orders-bulk-edit'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { ORDER_MENU_CLASS, orderActionItems } from '@/lib/order-action-menu'
import { routes } from '@/lib/routes'
import type { OrdersBulkRequest } from './orders-bulk-dialogs'
import { useOrderAppActions } from './use-order-app-actions'
import { useOrderInvoices } from './use-order-invoices'
import { useOrdersExport } from './use-orders-export'

type OrdersBulkActionsProps = {
  ids: string[]
  onMark: (ids: string[], mark: OrderMark) => void
  /** Archive (true) or unarchive (false) the selected orders. */
  onArchive: (ids: string[], archived: boolean) => void
  /** Tags, payment reminders, confirmation resends and cancel ask first: the page opens their dialog for these ids. */
  onRequest: (kind: OrdersBulkRequest['kind'], ids: string[]) => void
  /** Installed apps' order actions; those placed on the bulk bar show in its More actions. */
  appActions?: OrderActionGroup[]
  /** After an app action ran (or a bulk shipment was booked): clear the selection and reload. */
  onAppActionDone?: () => void
  /** The Automations app is installed: "Run automation" on the selection. */
  automations?: boolean
}

/** Most packing slips one print view loads (the ids ride in its URL). */
const PRINT_MAX = 100
/** Most orders one `orders.resendConfirmationMany` call takes (core RESEND_CONFIRMATION_BULK_MAX). */
const RESEND_MAX = 50

/**
 * Buttons for the selected orders: open them in the bulk-edit sheet, Mark as (fulfilled,
 * delivered, paid) and More actions, both built from the shared order menu
 * (`lib/order-action-menu.ts`) so the groups, icons and words match the row and order page:
 * print, payment reminders, tags, archive, export, installed apps' actions (a courier's Create
 * shipment opens the bulk shipment dialog with that courier picked), then cancel the ones with
 * nothing to refund (#1408).
 */
export default function OrdersBulkActions({
  ids,
  onMark,
  onArchive,
  onRequest,
  appActions = [],
  onAppActionDone,
  automations = false,
}: OrdersBulkActionsProps) {
  // Hooks
  const copy = useCopy(ordersContent)
  const bulkCopy = useCopy(ordersBulkContent)
  const appCopy = useCopy(orderAppActionsContent)
  const menu = useCopy(orderActionsMenuContent)
  const router = useRouter()
  const apps = useOrderAppActions(appActions, () => onAppActionDone?.())
  const automation = useRunAutomation('order', automations)
  /* The dialog stays open on its Booked step; the list reloads once the merchant closes it. */
  const [booked, setBooked] = useState(false)
  const { exporting, exportOrders } = useOrdersExport()
  const invoiceIds = useOrderInvoices(ids)
  const [printing, setPrinting] = useState(false)

  // Event handlers
  /* Thousands of ids don't fit in a URL: hand them to the sheet through sessionStorage. */
  const handleBulkEdit = () => {
    try {
      sessionStorage.setItem(BULK_EDIT_IDS_KEY, JSON.stringify(ids))
    } catch {
      toast.error(copy.bulk.failed)
      return
    }
    router.push(routes.orders.bulkEdit())
  }
  const handleExport = () => exportOrders(ids)
  const handlePrint = (kind: 'packing_slip' | 'pick_list' | 'invoice') => {
    if (ids.length > PRINT_MAX) return void toast.error(bulkCopy.printTooMany(PRINT_MAX))
    window.open(routes.orders.printDocuments(kind, ids), '_blank', 'noopener')
  }
  /* With the GST invoices app: one PDF of the issued invoices, as its Invoices page prints. */
  const handlePrintIssued = async (docIds: string[]) => {
    setPrinting(true)
    try {
      await openFile(() => api.gstInvoices.bulkPrint({ ids: docIds }))
    } catch (err) {
      toast.error(errorText(err, bulkCopy.printFailed))
    } finally {
      setPrinting(false)
    }
  }
  const handleResend = () => {
    if (ids.length > RESEND_MAX) return void toast.error(bulkCopy.resendTooMany(RESEND_MAX))
    onRequest('resend', ids)
  }
  const handleShippingClosed = () => {
    apps.closeShipping()
    if (booked) onAppActionDone?.()
    setBooked(false)
  }

  // Render logic
  const appItems = apps.items('bulk', null, ids)
  const labels = { ...menu.labels, ...menu.bulk }
  // Mark as: the same actions, icons and group order as every order menu, in short words.
  const markItems = orderActionItems(
    labels,
    {
      markFulfilled: { label: menu.marks.markFulfilled, onSelect: () => onMark(ids, 'fulfilled') },
      markDelivered: { label: menu.marks.markDelivered, onSelect: () => onMark(ids, 'delivered') },
      markPaid: { label: menu.marks.markPaid, onSelect: () => onMark(ids, 'paid') },
    },
    { groupLabels: menu.groups },
  )
  const moreItems = orderActionItems(
    labels,
    {
      printPackingSlip: { onSelect: () => handlePrint('packing_slip') },
      printPickList: { onSelect: () => handlePrint('pick_list') },
      // Only orders with an issued invoice print one; with no GST app, the store's template.
      printInvoices:
        invoiceIds === null
          ? { onSelect: () => handlePrint('invoice') }
          : invoiceIds.length > 0 && {
              label: bulkCopy.printIssuedInvoices(invoiceIds.length),
              disabled: printing,
              onSelect: () => void handlePrintIssued(invoiceIds),
            },
      resendConfirmation: { onSelect: handleResend },
      sendReminder: { onSelect: () => onRequest('remind', ids) },
      addTags: { onSelect: () => onRequest('addTags', ids) },
      removeTags: { onSelect: () => onRequest('removeTags', ids) },
      archive: { onSelect: () => onArchive(ids, true) },
      unarchive: { onSelect: () => onArchive(ids, false) },
      export: { disabled: exporting, onSelect: handleExport },
      // Unpaid orders only, on the order page's cancel path; paid ones are skipped and counted.
      cancel: { onSelect: () => onRequest('cancel', ids) },
    },
    {
      apps: [...automation.items(ids), ...appItems],
      appsHeading: menu.apps,
      groupLabels: menu.groups,
    },
  )

  return (
    <>
      <Button variant="outline" size="sm" className={COMPACT_BAR_BUTTON} onClick={handleBulkEdit}>
        <Pencil />
        {copy.bulk.bulkEdit}
      </Button>
      {/* Cancel is not a mark here: More actions > Cancel orders asks about refunds (#1408). */}
      <ActionMenu
        label={copy.bulk.markAs}
        trigger="button"
        buttonSize="sm"
        triggerClassName={COMPACT_BAR_BUTTON}
        align="start"
        items={markItems}
        compact
        contentClassName={ORDER_MENU_CLASS}
      />
      <ActionMenu
        label={appCopy.bulkMenu}
        trigger="button"
        buttonSize="sm"
        triggerClassName={COMPACT_BAR_BUTTON}
        align="start"
        items={moreItems}
        disabled={apps.busy}
        compact
        contentClassName={ORDER_MENU_CLASS}
      />
      <CreateShipmentDialog
        orderIds={apps.shipping?.orderIds ?? []}
        courier={apps.shipping?.providerId}
        onClose={handleShippingClosed}
        onBooked={() => setBooked(true)}
      />
      <RunAutomationDialog
        subjectType="order"
        ids={automation.target}
        onClose={automation.close}
        onDone={onAppActionDone}
      />
    </>
  )
}
