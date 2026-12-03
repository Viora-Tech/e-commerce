/**
 * SOURCE OF TRUTH: "Restore invoice" (undo cancel) on a cancelled tax invoice
 * WHAT:  `restoreLockOf` (pure rule), `invoiceRestoreLock` (reads the facts) and
 *        `restoreInvoice` (back to issued under the same number, optionally on a new date,
 *        the queued draft for the same parcel removed, the PDF drawn again, the replaced
 *        snapshot kept as a version and a note on the order).
 * WHY:   A cancelled number was never reused, so a merchant who cancelled invoices by mistake
 *        (12 invoices with the wrong date, 3 Dec 2026) could not get the same numbers back. A
 *        cancel is undone only while it is still invisible to GST: the month not filed or
 *        closed, on or before its GSTR-1 due date, and no other live invoice for the parcel.
 *        Credit notes are out of scope.
 * WHERE: `gstInvoices.restore` (packages/api/src/routers/gst-invoices-edit.ts); the invoice
 *        page's ⋯ menu and the order card's document row.
 */
import { dayKey } from '@commerce/dates'
import type { StoreTx } from '@commerce/db'
import { DocumentSnapshotSchema } from '@commerce/invoices'
import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import {
  checkNewInvoiceDate,
  dateChange,
  type EditLock,
  editLockOf,
  invoiceEditLock,
  invoiceVersions,
  wasEdited,
} from './edit-invoice'
import { InvoiceError, type InvoiceRow, regenerateDocument, writeLines } from './issue'
import { periodLabel } from './periods'
import { removeFromQueue } from './queue'
import { noteOnOrder } from './record-external'
import { invoice, invoiceVersion } from './schema'

export type RestoreLockReason =
  | 'not_tax_invoice'
  | 'not_cancelled'
  | 'external'
  | 'irn'
  | 'filed'
  | 'closed'
  | 'due_passed'
  | 'credited'
  | 'other_live'

export type RestoreLock = {
  restorable: boolean
  reason: RestoreLockReason | null
  /** The invoice's return month, `2026-11`. */
  period: string | null
  /** That month's GSTR-1 due date (ISO); restoring is allowed through this whole day. */
  dueDate: string | null
  /** A queued draft for the same parcel, removed when the invoice comes back. */
  draftQueued: boolean
}

type LockRow = Parameters<typeof editLockOf>[0]

/**
 * The rule: the same month rules as editing (the cancelled invoice is judged as if issued),
 * plus no other issued tax invoice for the same order and parcel.
 */
export function restoreLockOf(
  row: LockRow,
  facts: { filed: boolean; closed: boolean; credited: boolean; otherLive: boolean },
  now: Date,
): Omit<RestoreLock, 'draftQueued'> {
  const asIssued: EditLock = editLockOf({ ...row, status: 'issued' }, facts, now)
  const lock = (reason: RestoreLockReason | null) => ({
    restorable: reason === null,
    reason,
    period: asIssued.period,
    dueDate: asIssued.dueDate,
  })
  if (row.kind !== 'tax_invoice') return lock('not_tax_invoice')
  if (row.status !== 'cancelled') return lock('not_cancelled')
  const reason = asIssued.reason
  if (reason === 'not_tax_invoice' || reason === 'cancelled' || reason === 'not_issued') {
    return lock('not_cancelled')
  }
  if (reason) return lock(reason)
  if (facts.otherLive) return lock('other_live')
  return lock(null)
}

const sameParcel = (id: string | null) =>
  id ? eq(invoice.fulfillmentOrderId, id) : isNull(invoice.fulfillmentOrderId)

/** Live tax invoices for the same order and parcel, other than this one. */
async function siblings(tx: StoreTx, row: InvoiceRow) {
  return tx
    .select({ id: invoice.id, status: invoice.status })
    .from(invoice)
    .where(
      and(
        eq(invoice.orderId, row.orderId),
        eq(invoice.kind, 'tax_invoice'),
        inArray(invoice.status, ['draft', 'issued']),
        sameParcel(row.fulfillmentOrderId),
        ne(invoice.id, row.id),
      ),
    )
}

/** Whether this cancelled invoice may be restored now. */
export async function invoiceRestoreLock(
  tx: StoreTx,
  storeId: string,
  row: InvoiceRow,
  now = new Date(),
): Promise<RestoreLock> {
  // The edit lock reads the month and credit notes; restoring judges the row as if issued.
  const asIssued = await invoiceEditLock(tx, storeId, { ...row, status: 'issued' }, now)
  const others = await siblings(tx, row)
  const facts = {
    filed: asIssued.reason === 'filed',
    closed: asIssued.reason === 'closed',
    credited: asIssued.reason === 'credited',
    otherLive: others.some((o) => o.status === 'issued'),
  }
  return {
    ...restoreLockOf(row, facts, now),
    draftQueued: others.some((o) => o.status === 'draft'),
  }
}

const LOCK_MESSAGES: Record<RestoreLockReason, (period: string) => string> = {
  not_tax_invoice: () => 'Only a cancelled tax invoice can be restored',
  not_cancelled: () => 'This invoice is not cancelled',
  external: () => 'This invoice was issued in another billing system; restore it there',
  irn: () => 'An e-invoice whose IRN was cancelled cannot be restored',
  filed: (p) => `${p} is marked filed; the cancel can no longer be undone`,
  closed: (p) => `${p} is closed; reopen it to restore this invoice`,
  due_passed: (p) => `The GSTR-1 due date for ${p} has passed; the cancel can no longer be undone`,
  credited: () => 'A credit note is issued against this invoice',
  other_live: () =>
    'This order already has another issued invoice for these goods; cancel that one first',
}

/**
 * Undo a cancel: the invoice is issued again under its own number, on its own date or on
 * `invoiceDate` (`YYYY-MM-DD`, checked like an edit's new date). A queued draft for the same
 * parcel is deleted in the same transaction (drafts only), the replaced snapshot is kept as a
 * version, the document is rebuilt and its PDF marked to draw again, and the order notes it.
 */
export async function restoreInvoice(
  tx: StoreTx,
  storeId: string,
  invoiceId: string,
  input: { reason: string; invoiceDate?: string | null; author: string | null; now?: Date },
): Promise<InvoiceRow> {
  const now = input.now ?? new Date()
  const [row] = await tx.select().from(invoice).where(eq(invoice.id, invoiceId)).for('update')
  if (!row) throw new InvoiceError('not_found', `invoice ${invoiceId} not found`)
  const lock = await invoiceRestoreLock(tx, storeId, row, now)
  if (lock.reason) {
    throw new InvoiceError(
      'locked',
      LOCK_MESSAGES[lock.reason](lock.period ? periodLabel(lock.period) : ''),
    )
  }
  const reason = input.reason.trim()
  if (reason.length < 3) throw new InvoiceError('invalid', 'Say why the invoice is restored')
  const oldAt = row.invoiceDate ?? row.issuedAt
  const newAt =
    input.invoiceDate && input.invoiceDate !== dayKey(oldAt)
      ? await checkNewInvoiceDate(tx, storeId, row, input.invoiceDate, now)
      : null

  // The unique "one live invoice per parcel" index counts drafts: the draft goes first.
  const drafts = (await siblings(tx, row)).filter((o) => o.status === 'draft')
  await removeFromQueue(
    tx,
    drafts.map((d) => d.id),
  )

  const prior = DocumentSnapshotSchema.parse(row.snapshot)
  const changes = ['Cancel undone', ...(newAt ? [dateChange(oldAt, newAt)] : [])]
  const edited = await wasEdited(tx, invoiceId)
  const version = (await invoiceVersions(tx, invoiceId)).length + 1
  await tx.insert(invoiceVersion).values({
    storeId,
    invoiceId,
    version,
    snapshot: prior,
    changes,
    reason,
    createdBy: input.author,
  })
  await tx
    .update(invoice)
    .set({
      status: 'issued',
      cancelledAt: null,
      cancelReason: null,
      ...(newAt ? { invoiceDate: newAt } : {}),
      updatedAt: new Date(),
    })
    .where(eq(invoice.id, invoiceId))

  let restored: InvoiceRow
  if (edited) {
    // An invoice corrected by hand keeps its edits: only the printed date moves.
    const doc = newAt ? { ...prior, issuedAt: newAt.toISOString() } : prior
    const [updated] = await tx
      .update(invoice)
      .set({ snapshot: doc, pdfStatus: 'pending', pdfError: null, updatedAt: new Date() })
      .where(eq(invoice.id, invoiceId))
      .returning()
    if (!updated) throw new InvoiceError('not_found', `invoice ${invoiceId} not found`)
    await writeLines(tx, storeId, invoiceId, doc)
    restored = updated
  } else {
    restored = await regenerateDocument(tx, storeId, invoiceId)
  }

  const note = `Tax invoice ${row.number ?? ''} restored (cancel undone).${newAt ? ` ${dateChange(oldAt, newAt)}.` : ''} Reason: ${reason}`
  await noteOnOrder(tx, storeId, row.orderId, note.slice(0, 2000), input.author)
  return restored
}
