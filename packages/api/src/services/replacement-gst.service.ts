/** SOURCE OF TRUTH: replacementGst — WHAT: the GST facts beside a replacement order ("Mark as replacement"): does the old order have an issued invoice here, a credit note, until when one may be made, and where the new order stands (issued, in the queue, out of it) / WHY: the owner and their accountant decide; this only reads, and marking a replacement never changes GST / WHERE: routers/order-replacement.ts */
import { order, type StoreTx } from '@commerce/db'
import {
  creditNoteCutoff,
  GST_INVOICES_ID,
  invoice,
  liveDocuments,
  loadSettings,
  queuedInvoiceDrafts,
} from '@commerce/plugin-gst-invoices/server'
import { and, eq } from 'drizzle-orm'
import { getStoreApps } from './apps.service'

export type ReplacementGst = {
  /** The old order. `invoice`: its issued tax invoice here, null when there is none. */
  old: {
    invoice: { number: string | null } | null
    creditNote: { number: string | null } | null
    /** The last moment a credit note may be made for it (s.34(2), `creditNoteCutoff`). */
    creditNoteUntil: Date
    creditNotePassed: boolean
    /** When it was sold, and the platform that billed it when it was brought over. */
    placedAt: Date
    importedFrom: string | null
  }
  /** The replacement: its invoice is issued, waits in the queue, or is not in the queue. */
  made: { state: 'issued' | 'queued' | 'out'; number: string | null }
}

/** Null when the GST invoices app is not installed, or either order is gone. */
export async function replacementGst(
  tx: StoreTx,
  storeId: string,
  /** `orderId` null: an exchange or claim whose new item has not gone out. */
  pair: { orderId: string | null; replacesOrderId: string },
  now = new Date(),
): Promise<ReplacementGst | null> {
  const apps = await getStoreApps(tx, storeId)
  if (!apps.installed.includes(GST_INVOICES_ID)) return null
  const [old] = await tx
    .select({ placedAt: order.placedAt, importedFrom: order.importedFrom })
    .from(order)
    .where(eq(order.id, pair.replacesOrderId))
  if (!old) return null
  const issued = async (orderId: string, kind: 'tax_invoice' | 'credit_note') =>
    (await liveDocuments(tx, orderId, kind)).find((d) => d.status === 'issued') ?? null
  const oldInvoice = await issued(pair.replacesOrderId, 'tax_invoice')
  const creditNote = await issued(pair.replacesOrderId, 'credit_note')
  const settings = await loadSettings(tx, storeId)
  // No invoice here (an imported order was billed elsewhere): the sale date stands in for it.
  const creditNoteUntil = creditNoteCutoff(
    oldInvoice?.invoiceDate ?? oldInvoice?.issuedAt ?? old.placedAt,
    settings.gstr9FiledOn,
  )
  const newInvoice = pair.orderId ? await issued(pair.orderId, 'tax_invoice') : null
  const [queued] =
    newInvoice || !pair.orderId
      ? []
      : await tx
          .select({ id: invoice.id })
          .from(invoice)
          .where(and(eq(invoice.orderId, pair.orderId), queuedInvoiceDrafts()))
          .limit(1)
  return {
    old: {
      invoice: oldInvoice ? { number: oldInvoice.number } : null,
      creditNote: creditNote ? { number: creditNote.number } : null,
      creditNoteUntil,
      creditNotePassed: now.getTime() > creditNoteUntil.getTime(),
      placedAt: old.placedAt,
      importedFrom: old.importedFrom,
    },
    made: {
      state: newInvoice ? 'issued' : queued ? 'queued' : 'out',
      number: newInvoice?.number ?? null,
    },
  }
}
