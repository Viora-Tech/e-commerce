/**
 * The sidebar's counts (Orders 28, Shipments 28, GST invoices Queue 10) come from the admin
 * layout, a server component, so they only change when the layout is read again. Pages that
 * keep their rows in client state (the Orders list, the Shipments workspace) reload just their
 * rows after an action, which left the counts stale until a hard refresh. Every API call that can
 * move a count is listed here; once one succeeds, `api-client` calls `noteCountsChanged()` and
 * the layout's `RefreshNavCounts` reads the page again (`router.refresh()`, client state kept).
 */

/** Fired on `window` after a count-changing call succeeded. */
export const NAV_COUNTS_EVENT = 'admin:nav-counts-changed'

/**
 * Set for a few seconds after such a call: the layout then reads the apps' sidebar counts afresh
 * instead of the server's one-minute app bar cache (the GST Queue fills from a worker).
 */
export const NAV_COUNTS_FRESH_COOKIE = 'nav_counts_fresh'
/** How long the cookie lives, in seconds: covers the quick refresh and the late one. */
const FRESH_SECONDS = 15

/** Procedure paths (`orders.createShipment`) whose success can change a sidebar count. */
const COUNT_CHANGING_CALLS: ReadonlySet<string> = new Set([
  // Booking, shipping and undoing it: Orders and Shipments (to ship), courier app counts.
  'orders.fulfil',
  'orders.fulfilAll',
  'orders.createShipment',
  'orders.cancelShipment',
  'orders.returnShipmentToBooked',
  'orders.sendBackShipment',
  'orders.markShipmentCancelled',
  'orders.markNotShipped',
  'orders.markLineNotShipped',
  // A reshipped lost parcel reads To ship until its new tracking is added.
  'orders.addTracking',
  'orders.markNotDelivered',
  'orders.holdFulfillment',
  'orders.releaseFulfillment',
  'shipments.bulkBook',
  'shipments.splitParcel',
  'shipments.joinParcels',
  'shipments.recordStatus',
  'shipments.markLost',
  'shipments.reship',
  // Order status, edits, payment, cancel and restore: what waits to ship changes.
  'orders.setStatus',
  'orders.edit',
  'orders.cancel',
  'orders.restore',
  'orders.refund',
  'orders.capture',
  'orders.collectPayment',
  'orders.archiveMany',
  'orders.deleteTestOrders',
  'orders.deleteOrder',
  // Drafts: the Drafts count.
  'orders.convertDraft',
  'orders.deleteDraft',
  'orders.deleteDrafts',
  'orders.takeOverCheckoutDraft',
  // GST invoices: the Queue count.
  'gstInvoices.queue.add',
  'gstInvoices.queue.remove',
  'gstInvoices.queue.issue',
  'gstInvoices.queue.recordExternal',
  'gstInvoices.queue.recordExternalMany',
  'gstInvoices.queue.undoExternal',
  'gstInvoices.generate',
  'gstInvoices.regenerate',
  'gstInvoices.cancel',
  'gstInvoices.creditNote',
  'gstInvoices.saveEdit',
  'gstInvoices.restore',
  'gstInvoices.emailInvoice',
  'gstInvoices.bulkEmail',
  // Quantity breaks: the Deals count and "2 deals live".
  'quantityBreaks.save',
  'quantityBreaks.setLive',
  'quantityBreaks.duplicate',
  'quantityBreaks.delete',
])

/** Can this call's success change a sidebar count? `path` as oRPC gives it (`['orders', 'cancel']`). */
export function changesNavCounts(path: readonly string[]): boolean {
  return COUNT_CHANGING_CALLS.has(path.join('.'))
}

/** A count-changing call succeeded: mark the counts fresh and tell `RefreshNavCounts`. */
export function noteCountsChanged(): void {
  if (typeof window === 'undefined') return
  // biome-ignore lint/suspicious/noDocumentCookie: a short-lived flag the layout reads on refresh
  document.cookie = `${NAV_COUNTS_FRESH_COOKIE}=1; max-age=${FRESH_SECONDS}; path=/; samesite=lax`
  window.dispatchEvent(new Event(NAV_COUNTS_EVENT))
}
