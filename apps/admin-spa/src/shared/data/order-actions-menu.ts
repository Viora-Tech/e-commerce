import type { OrderActionGroupLabels, OrderActionId } from '@/lib/order-action-menu'

/**
 * The words for every order action (owner, 29 Nov 2026): the row ⋯, the order page's More
 * actions and the bulk menus read the same label, with plural forms for selected orders.
 */
export const orderActionsMenuContent = {
  labels: {
    open: 'Open order',
    openNewTab: 'Open in a new tab',
    sameCustomer: 'Orders from this customer',
    viewStatusPage: 'View order status page',
    copyNumber: 'Copy order number',
    copyPayLink: 'Copy payment link',
    createShipment: 'Create shipment',
    markFulfilled: 'Mark as fulfilled',
    markDelivered: 'Mark as delivered',
    hold: 'Hold fulfilment',
    printLabel: 'Print label',
    printPackingSlip: 'Print packing slip',
    printPickList: 'Print pick list',
    printInvoices: 'Print invoices',
    markNotShipped: 'Mark as unfulfilled',
    addTracking: 'Add tracking',
    markNotDelivered: 'Mark as not delivered',
    cancelShipment: 'Cancel shipment',
    returnToSender: 'Return to sender (RTO)',
    markPaid: 'Mark as paid',
    sendOrderLink: 'Send order link',
    resendConfirmation: 'Resend order confirmation',
    sendReminder: 'Send payment reminder',
    askPayOnline: 'Ask to pay online',
    requestBalance: 'Request balance',
    viewInvoices: 'View invoices',
    convertDraft: 'Convert to order (unpaid)',
    editDraft: 'Edit',
    addTags: 'Add tags',
    removeTags: 'Remove tags',
    duplicate: 'Duplicate order',
    markReplacement: 'Mark as replacement',
    editReplacement: 'Edit replacement',
    removeReplacement: 'Remove replacement link',
    archive: 'Archive order',
    unarchive: 'Unarchive order',
    restore: 'Restore order',
    export: 'Export as CSV',
    cancel: 'Cancel order',
    deleteOrder: 'Delete order',
    deleteDraft: 'Delete draft',
  } satisfies Record<OrderActionId, string>,
  /** The bulk menus' plural forms; the rest read the same as on one order. */
  bulk: {
    printPackingSlip: 'Print packing slips',
    sendReminder: 'Send payment reminders',
    resendConfirmation: 'Resend order confirmations',
    archive: 'Archive orders',
    unarchive: 'Unarchive orders',
    cancel: 'Cancel orders',
  } satisfies Partial<Record<OrderActionId, string>>,
  /** Under the "Mark as" button the verb is already said: "Mark as ▾ Fulfilled". */
  marks: {
    markFulfilled: 'Fulfilled',
    markDelivered: 'Delivered',
    markPaid: 'Paid',
  },
  /** The small label over each group of every order menu; Cancel order has none. */
  groups: {
    open: 'Open',
    ship: 'Ship',
    payment: 'Payment',
    organise: 'Organise',
  } satisfies OrderActionGroupLabels,
  apps: 'Apps',
}
