/** SOURCE OF TRUTH: recordedPdfCheck, makeRecordedPdf, pdfMadeHere — WHAT "Make PDF" on an
 * invoice recorded with "Already invoiced" (issued outside Koomerce, before the move from
 * Shopify): draw its PDF with the store's template under the recorded number and date / WHY
 * owner, 5 Dec 2026: such invoices still need a printable copy (Claw Gears #1031,
 * INV/26-27/658 of 3 Nov 2026). It never takes a number, never moves a counter and never moves
 * the date; the recorded taxable value and GST stay as they are, so GSTR-1 does not change,
 * unless the recorded row has no figures at all, when it takes the order's.
 */
import type { StoreTx } from '@commerce/db'
import { type DocumentSnapshot, DocumentSnapshotSchema } from '@commerce/invoices'
import { and, eq } from 'drizzle-orm'
import {
  getDocument,
  InvoiceError,
  type InvoiceRow,
  loadSettings,
  orderSnapshot,
  totalsColumns,
  writeLines,
} from './issue'
import { noteOnOrder } from './record-external'
import { documentIssuer } from './registration'
import { pdfKeyFor, type RenderDeps, renderSnapshot } from './render'
import { invoice } from './schema'

type PdfRow = Pick<InvoiceRow, 'source' | 'pdfStatus'>

/** A recorded invoice whose PDF was made here with "Make PDF" (or is being drawn again). */
export const pdfMadeHere = (row: PdfRow) => row.source === 'external' && row.pdfStatus !== 'none'

/** Taxable value and GST (CGST + SGST + IGST), in paise. */
export type RecordedFigures = { taxablePaise: number; taxPaise: number; totalPaise: number }

export type RecordedPdfCheck = {
  number: string
  invoiceDate: Date
  /** What the recorded row says (what GSTR-1 counts). */
  recorded: RecordedFigures
  /** What the order works out now, as issuing would. */
  order: RecordedFigures
  /** The two differ: the PDF keeps the recorded amounts, and the member is warned first. */
  differs: boolean
  /** The recorded row has no figures at all: the PDF and the row take the order's. */
  usesOrder: boolean
}

const figuresOf = (t: {
  taxablePaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  totalPaise: number
}): RecordedFigures => ({
  taxablePaise: t.taxablePaise,
  taxPaise: t.cgstPaise + t.sgstPaise + t.igstPaise,
  totalPaise: t.totalPaise,
})

/** Why "Make PDF" is refused on this row, or null when it may run. */
export function recordedPdfProblem(
  row: Pick<InvoiceRow, 'kind' | 'status' | 'source' | 'number' | 'invoiceDate' | 'pdfStatus'>,
): string | null {
  const name = row.number ?? 'This invoice'
  if (row.kind !== 'tax_invoice') return 'Only a tax invoice gets a PDF this way'
  if (row.source !== 'external') {
    return `${name} was issued in Koomerce and already has its PDF`
  }
  if (row.status === 'cancelled') {
    return `${name} is cancelled. Restore it so it is issued again, then make its PDF.`
  }
  if (row.status !== 'issued') return `${name} is not issued yet`
  if (!row.number || !row.invoiceDate) {
    return 'This invoice was recorded without its number and date, so a PDF cannot print them. Undo it and record it again with both.'
  }
  if (row.pdfStatus !== 'none') return `${name} already has a PDF made in Koomerce`
  return null
}

type Plan = RecordedPdfCheck & { row: InvoiceRow; doc: DocumentSnapshot }

/**
 * The order worked out again under the recorded number and date (the same `orderSnapshot`
 * issuing and recording use), compared with what the row recorded. The document to print is the
 * recorded one, with its number and date, unless the row has no figures.
 */
async function planOf(tx: StoreTx, storeId: string, invoiceId: string): Promise<Plan> {
  const row = await getDocument(tx, invoiceId)
  if (!row) throw new InvoiceError('not_found', 'Invoice not found')
  const problem = recordedPdfProblem(row)
  if (problem) throw new InvoiceError('invalid', problem)
  const number = row.number as string
  const invoiceDate = row.invoiceDate as Date
  const stored = DocumentSnapshotSchema.parse(row.snapshot)
  const fresh = await orderSnapshot(
    tx,
    storeId,
    row.orderId,
    'tax_invoice',
    number,
    invoiceDate,
    await loadSettings(tx, storeId),
    row.buyerGstin,
    stored.exportSupply,
    await documentIssuer(tx, row.gstRegistrationId),
    row.fulfillmentOrderId,
  )
  const recorded = figuresOf(row)
  const order = figuresOf(fresh.totals)
  const usesOrder =
    recorded.taxablePaise === 0 && recorded.taxPaise === 0 && recorded.totalPaise === 0
  const differs =
    !usesOrder &&
    (recorded.taxablePaise !== order.taxablePaise || recorded.taxPaise !== order.taxPaise)
  // Always the recorded number and date, whatever the stored copy says.
  const doc: DocumentSnapshot = usesOrder
    ? fresh
    : { ...stored, number, issuedAt: invoiceDate.toISOString() }
  return { row, doc, number, invoiceDate, recorded, order, differs, usesOrder }
}

/** What "Make PDF" will do, for its dialog: refused with the reason, or the two sets of figures. */
export async function recordedPdfCheck(
  tx: StoreTx,
  storeId: string,
  invoiceId: string,
): Promise<RecordedPdfCheck> {
  const { row: _row, doc: _doc, ...check } = await planOf(tx, storeId, invoiceId)
  return check
}

/**
 * "Make PDF": draws the recorded invoice with the store's template and keeps the file, so it
 * downloads, prints and emails like any invoice from then on. When the order now works out
 * differently from what was recorded, it runs only with `acceptDifference` (the dialog showed
 * the warning) and prints the recorded amounts. The order's timeline gets a note by `author`.
 */
export async function makeRecordedPdf(
  deps: RenderDeps,
  invoiceId: string,
  opts: { acceptDifference?: boolean | undefined; author?: string | null | undefined } = {},
): Promise<InvoiceRow> {
  const plan = await deps.inStore((tx) => planOf(tx, deps.storeId, invoiceId))
  if (plan.differs && !opts.acceptDifference) {
    throw new InvoiceError(
      'invalid',
      `The order now works out differently from what ${plan.number} recorded. Check the amounts and confirm to keep the recorded ones.`,
    )
  }
  const bytes = await renderSnapshot(deps, plan.doc)
  const key = plan.row.pdfKey ?? pdfKeyFor(deps.storeId)
  await (await deps.storage()).put({ key, body: bytes, contentType: 'application/pdf' })
  return deps.inStore(async (tx) => {
    const now = new Date()
    const [updated] = await tx
      .update(invoice)
      .set({
        pdfKey: key,
        pdfStatus: 'ready',
        pdfError: null,
        snapshot: plan.doc,
        // Only a row without figures takes the order's; otherwise GSTR-1 stays as recorded.
        ...(plan.usesOrder ? totalsColumns(plan.doc) : {}),
        updatedAt: now,
      })
      // Two clicks at once: only the first one makes it.
      .where(and(eq(invoice.id, invoiceId), eq(invoice.pdfStatus, 'none')))
      .returning()
    if (!updated) {
      throw new InvoiceError('invalid', `${plan.number} already has a PDF made in Koomerce`)
    }
    if (plan.usesOrder) await writeLines(tx, deps.storeId, invoiceId, plan.doc)
    await noteOnOrder(
      tx,
      deps.storeId,
      plan.row.orderId,
      `Made a PDF for recorded invoice ${plan.number}`,
      opts.author ?? null,
    )
    return updated
  })
}
