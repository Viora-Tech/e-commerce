/** SOURCE OF TRUTH: "Recalculate GST from products" on a tax invoice, queued or issued — WHAT the guard (not cancelled, not in GSTR-1), the order-line refresh and the rebuild (an issued one keeps its number) / WHY an order keeps the GST it was placed with, and issuing reads the order, so a product whose Charge GST or rate was fixed later needs this to correct an invoice that is not yet in GSTR-1 */
import { refreshOrderLineGst } from '@commerce/core/refresh-gst'
import type { StoreTx } from '@commerce/db'
import { wasEdited } from './edit-invoice'
import { getDocument, InvoiceError, liveDocuments, regenerateDocument } from './issue'
import type { invoice } from './schema'

type Row = Pick<typeof invoice.$inferSelect, 'kind' | 'status' | 'reportedPeriod' | 'number'>

/** Why this document cannot take its products' GST now, or null when it can. */
function gstRefreshBlock(row: Row): InvoiceError | null {
  if (row.kind !== 'tax_invoice') {
    return new InvoiceError('invalid', 'Only a tax invoice can be recalculated')
  }
  if (row.status === 'cancelled') {
    return new InvoiceError('invalid', `${row.number} is cancelled`)
  }
  if (row.reportedPeriod) {
    return new InvoiceError(
      'locked',
      `${row.number} is reported in GSTR-1 for ${row.reportedPeriod}; issue a credit note instead`,
    )
  }
  return null
}

/**
 * The order's lines take their products' GST rate and HSN as they are now, and the invoice is
 * rebuilt under the same number and date (its PDF goes back to pending, so it renders again).
 * A queued draft is rebuilt the same way and stays in the queue, without a number; so are the
 * order's other queued parcels, which bill the same lines. What the shopper paid never changes.
 * Checked before anything is written, so a filed or cancelled invoice leaves the order alone.
 */
export async function refreshInvoiceGst(tx: StoreTx, storeId: string, invoiceId: string) {
  const row = await getDocument(tx, invoiceId)
  if (!row) throw new InvoiceError('not_found', `invoice ${invoiceId} not found`)
  const block = gstRefreshBlock(row)
  if (block) throw block
  // Rebuilding from the order would undo an edit made by hand on the invoice page.
  if (await wasEdited(tx, row.id)) {
    throw new InvoiceError(
      'invalid',
      `${row.number} was edited by hand; change it with Edit invoice`,
    )
  }
  const changedLines = await refreshOrderLineGst(tx, row.orderId)
  const updated = await regenerateDocument(tx, storeId, row.id)
  if (changedLines > 0) {
    for (const other of await liveDocuments(tx, row.orderId, 'tax_invoice')) {
      if (other.id !== row.id && other.status === 'draft') {
        await regenerateDocument(tx, storeId, other.id)
      }
    }
  }
  return { row: updated, changedLines }
}
