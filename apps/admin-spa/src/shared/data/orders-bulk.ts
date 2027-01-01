/** Copy for the orders list's More actions on selected orders, and the packing-slip print view. */
export const ordersBulkContent = {
  addTags: 'Add tags',
  removeTags: 'Remove tags',
  addTagsTitle: (n: number) => `Add tags to ${n} ${n === 1 ? 'order' : 'orders'}`,
  removeTagsTitle: (n: number) => `Remove tags from ${n} ${n === 1 ? 'order' : 'orders'}`,
  tagsDone: (n: number) => `Tags updated on ${n} ${n === 1 ? 'order' : 'orders'}`,
  remind: 'Send payment reminders',
  remindTitle: (n: number) => `Send payment reminders for ${n} ${n === 1 ? 'order' : 'orders'}?`,
  remindBody:
    'Each customer still waiting to pay by UPI or bank transfer gets an email (and WhatsApp when set up) with your payment details. Orders already paid, paid another way, or reminded in the last 6 hours are skipped.',
  remindConfirm: 'Send reminders',
  remindDone: (sent: number, skipped: number, failed: number) =>
    [
      `${sent} ${sent === 1 ? 'reminder' : 'reminders'} sent`,
      skipped > 0 ? `${skipped} skipped` : null,
      failed > 0 ? `${failed} failed` : null,
    ]
      .filter(Boolean)
      .join(', '),
  resendTitle: (n: number) => `Resend the confirmation for ${n} ${n === 1 ? 'order' : 'orders'}?`,
  resendBody:
    'Each customer gets their order confirmation again by email (and WhatsApp when set up). Cancelled orders, orders with no email or phone, and orders resent in the last 5 minutes are skipped.',
  resendConfirm: 'Resend confirmations',
  /** The API takes at most this many orders in one go. */
  resendTooMany: (max: number) => `Select up to ${max} orders to resend confirmations`,
  resendDone: (sent: number, skipped: number) =>
    [
      `${sent} ${sent === 1 ? 'confirmation' : 'confirmations'} resent`,
      skipped > 0 ? `${skipped} skipped` : null,
    ]
      .filter(Boolean)
      .join(', '),
  export: 'Export as CSV',
  exportDone: (n: number) => `${n} ${n === 1 ? 'order' : 'orders'} exported`,
  exportFailed: 'Could not export orders',
  print: 'Print packing slips',
  printTooMany: (max: number) => `Print up to ${max} packing slips at a time`,
  printPickList: 'Print pick list',
  printInvoices: 'Print invoices',
  printIssuedInvoices: (n: number) => `Print ${n} ${n === 1 ? 'invoice' : 'invoices'}`,
  printFailed: 'Could not print the invoices',
  /** #1007: off the working tabs (All, Unfulfilled…) into Archived, or back. */
  archive: 'Archive orders',
  unarchive: 'Unarchive orders',
  archived: (n: number, skipped: number) =>
    `${n} ${n === 1 ? 'order' : 'orders'} archived` +
    (skipped > 0 ? `, ${skipped} already archived` : ''),
  unarchived: (n: number, skipped: number) =>
    `${n} ${n === 1 ? 'order' : 'orders'} unarchived` +
    (skipped > 0 ? `, ${skipped} were not archived` : ''),
  archiveFailed: 'Could not change the orders. Try again.',
  /** #1408: only orders with nothing to refund; paid ones are cancelled from their own page. */
  cancel: 'Cancel orders',
  cancelTitle: (n: number) =>
    n === 0 ? 'No orders to cancel' : n === 1 ? 'Cancel 1 order?' : `Cancel ${n} orders?`,
  cancelBody:
    'Only orders with nothing to refund are cancelled: not paid yet (cash on delivery not collected, a checkout never paid) or already refunded in full.',
  cancelBodySkipping: (skipped: number) =>
    `${skipped} of the selected ${skipped === 1 ? 'order is' : 'orders are'} skipped: paid, shipped, imported or already cancelled. Cancel a paid order from its page to choose how the money goes back.`,
  cancelRestock: 'Restock the items',
  cancelNotify: 'Email customers that their order was cancelled',
  cancelConfirm: 'Cancel orders',
  /** Bulk Mark as fulfilled (owner, 11 Nov 2026): one courier, a tracking number per order. */
  fulfilTitle: (n: number) =>
    n === 0 ? 'No orders to fulfil' : `Mark ${n} ${n === 1 ? 'order' : 'orders'} as fulfilled`,
  fulfilBody: 'Everything left on each order is packed and goes out with the courier you pick.',
  fulfilSkipping: (n: number) =>
    `${n} of the selected ${n === 1 ? 'order is' : 'orders are'} skipped: already packed, cancelled or imported.`,
  fulfilCourier: 'Courier',
  fulfilCourierName: 'Courier name',
  fulfilCourierNamePlaceholder: 'Hand delivery, local courier…',
  fulfilTracking: 'Tracking numbers (optional)',
  fulfilTrackingPlaceholder: 'Tracking number',
  fulfilLinkNoNumber: 'This link has no tracking number in it. Enter the tracking number.',
  fulfilNotListed: (n: number) =>
    `${n} more ${n === 1 ? 'order is' : 'orders are'} not on this page; packed without a tracking number.`,
  fulfilNotify: 'Notify customers',
  fulfilConfirm: 'Mark as fulfilled',
  fulfilDone: (n: number, skipped: number) =>
    `${n} marked fulfilled` +
    (skipped > 0
      ? `, ${skipped} skipped (nothing left to pack, on hold, cancelled or imported)`
      : ''),
  /** Bulk Mark as delivered hands over only what already went out (owner, 11 Nov 2026). */
  deliveredDone: (n: number, skipped: number) =>
    `${n} marked delivered` +
    (skipped > 0 ? `, ${skipped} skipped (not shipped yet, cancelled or imported)` : ''),
  cancelKeep: 'Keep them',
  cancelDone: (cancelled: number, skipped: number, queued: number, failed: number) =>
    [
      `${cancelled} ${cancelled === 1 ? 'order' : 'orders'} cancelled`,
      queued > 0 ? `${queued} sent for approval` : null,
      skipped > 0
        ? `${skipped} skipped (paid or no longer cancellable: cancel those from their page)`
        : null,
      failed > 0 ? `${failed} could not be cancelled` : null,
    ]
      .filter(Boolean)
      .join(', '),
  csv: {
    order: 'Order',
    date: 'Date',
    customer: 'Customer',
    email: 'Email',
    phone: 'Phone',
    line1: 'Address',
    line2: 'Address line 2',
    city: 'City',
    state: 'State',
    pincode: 'PIN code',
    total: 'Total (₹)',
    payment: 'Payment',
    fulfilment: 'Fulfilment',
    status: 'Status',
    tags: 'Tags',
  },
}

/** The print view for the packing slips of the orders selected on the list. */
export const packingSlipsContent = {
  title: 'Packing slips',
  ready: (n: number) => `${n} packing ${n === 1 ? 'slip' : 'slips'} ready to print`,
  readyOrders: (n: number) => `${n} ${n === 1 ? 'order' : 'orders'} ready to print`,
  none: 'No orders to print. Pick orders on the Orders list first.',
  failed: 'Some of the selected orders could not be found, so their slips are missing.',
  print: 'Print',
  back: 'Back to orders',
}
