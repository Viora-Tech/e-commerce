/** SOURCE OF TRUTH: GST invoice PDF procedures — WHAT: one PDF, a zip of PDFs and one merged PDF for the printer (bulk ones refuse a selection with no PDF; `checkBulkPdfs` counts left-out recorded invoices first, #1842); each marks the invoices printed / WHY: kept out of gst-invoices.ts (500-line cap) and spread into `gstInvoicesRouter`, so the paths stay `gstInvoices.download`, `bulkDownload` and `bulkPrint`; the Invoices list shows "Not printed" until one of these ran (owner, 18 Nov 2026) */
import { permissions } from '@commerce/core'
import { mergePdfs, zipFiles } from '@commerce/invoices/render'
import {
  documentsByIds,
  hasPdf,
  InvoiceError,
  markPrinted,
  pdfBytes,
  pdfFilename,
} from '@commerce/plugin-gst-invoices/server'
import { z } from 'zod'
import { can, heavy } from '../procedures'
import { asOrpc, type Ctx, renderDeps, requireInstalled } from './gst-invoices-context'
import { Selection, selectedIds } from './gst-invoices-selection'

const file = (bytes: Uint8Array, name: string, type = 'application/pdf') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type })

/**
 * The selected documents that have a PDF, and how many were left out: invoices recorded from
 * outside Koomerce have none until "Make PDF" drew one.
 */
async function pdfRows(context: Ctx, input: z.infer<typeof Selection>) {
  const rows = await documentsByIds(context.tx, await selectedIds(context, input))
  const withPdf = rows.filter(hasPdf)
  return { withPdf, skipped: rows.length - withPdf.length }
}

/** Nothing to print or zip: refuse, instead of a blank PDF or an empty zip (#1842). */
function requirePdf(rows: readonly unknown[]) {
  if (rows.length === 0) {
    throw new InvoiceError(
      'no_pdf',
      'None of the selected invoices has a PDF. Recorded invoices need Make PDF first.',
    )
  }
}

export const fileProcedures = {
  /** One document's PDF. */
  download: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const [row] = await documentsByIds(context.tx, [input.id])
        if (!row) throw new InvoiceError('not_found', 'Document not found')
        const pdf = await pdfBytes(renderDeps(context), row.id)
        await markPrinted(context.tx, [row.id])
        return file(pdf, pdfFilename(row))
      } catch (err) {
        asOrpc(err)
      }
    }),

  /**
   * Check a bulk print or download before it runs: how many selected documents have a PDF, and
   * how many recorded invoices without one would be left out. The Invoices bulk bar asks first,
   * so it can say "none has a PDF" in the member's language and count the left-out ones (#1842).
   */
  checkBulkPdfs: can(permissions.ORDERS_READ)
    .input(Selection)
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      const { withPdf, skipped } = await pdfRows(context, input)
      return { withPdf: withPdf.length, skipped }
    }),

  /** A zip of PDFs, one per selected document. */
  bulkDownload: can(permissions.ORDERS_READ)
    .use(heavy('bulk'))
    .input(Selection)
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const { withPdf } = await pdfRows(context, input)
        requirePdf(withPdf)
        const deps = renderDeps(context)
        const files = []
        for (const row of withPdf)
          files.push({ name: pdfFilename(row), bytes: await pdfBytes(deps, row.id) })
        await markPrinted(
          context.tx,
          withPdf.map((r) => r.id),
        )
        return file(zipFiles(files), 'invoices.zip', 'application/zip')
      } catch (err) {
        asOrpc(err)
      }
    }),

  /** One merged PDF for the printer. */
  bulkPrint: can(permissions.ORDERS_READ)
    .use(heavy('bulk'))
    .input(Selection)
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const { withPdf } = await pdfRows(context, input)
        requirePdf(withPdf)
        const deps = renderDeps(context)
        const files = []
        for (const row of withPdf) files.push(await pdfBytes(deps, row.id))
        await markPrinted(
          context.tx,
          withPdf.map((r) => r.id),
        )
        return file(await mergePdfs(files), 'invoices-print.pdf')
      } catch (err) {
        asOrpc(err)
      }
    }),
}
