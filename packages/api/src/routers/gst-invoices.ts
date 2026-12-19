import { enqueueAppJob, listGstNumbers, permissions } from '@commerce/core'
import { DocumentSnapshotSchema, InvoiceSettingsSchema } from '@commerce/invoices'
import { zipFiles } from '@commerce/invoices/render'
import {
  cancelInvoice,
  challansForOrder,
  documentIssuer,
  documentsByIds,
  documentsForOrder,
  GST_INVOICES_ID,
  gstr1ForPeriod,
  hasPdf,
  issueCreditNotes,
  issueDocument,
  issueDrafts,
  listPeriods,
  loadSettings,
  markFiled,
  queueStats,
  regenerateKeepingEdits,
  removeFromQueue,
  renderAndStore,
  saveSettings,
  setClosed,
} from '@commerce/plugin-gst-invoices/server'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { BULK_MAX, can, heavy } from '../procedures'
import {
  createEmailBatch,
  emailBatch,
  mediaUrls,
  orderEmail,
  orderRefunds,
  storeGstin,
  storeName,
} from '../services/gst-invoices.service'
import { challanProcedures } from './gst-invoices-challans'
import {
  asOrpc,
  Gst,
  gstScope,
  Period,
  queueChanged,
  renderDeps,
  requireInstalled,
} from './gst-invoices-context'
import { invoiceEditProcedures } from './gst-invoices-edit'
import { fileProcedures } from './gst-invoices-files'
import { documentList, documentListIds, queueList } from './gst-invoices-lists'
import {
  addToQueue,
  emailOrderInvoice,
  emailTestCopy,
  generateInvoice,
  invoiceFixProcedures,
} from './gst-invoices-order-actions'
import {
  makeRecordedPdfProcedure,
  recordExternal,
  recordExternalMany,
  recordedPdfCheckProcedure,
  undoExternal,
} from './gst-invoices-record'
import { returnsProcedures } from './gst-invoices-returns'
import { Selection, selectedIds } from './gst-invoices-selection'
import { seriesNext, seriesProcedures } from './gst-invoices-series'

const IssueBatch = z.object({
  items: z
    .array(z.object({ id: z.uuid(), invoiceDate: z.coerce.date() }))
    .min(1)
    .max(200),
})

const file = (bytes: Uint8Array, name: string, type = 'application/pdf') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type })

export const gstInvoicesRouter = {
  /** The store's GST numbers for the picker at the top of the app, and which one is the default. */
  gstNumbers: can(permissions.ORDERS_READ).handler(async ({ context }) => {
    await requireInstalled(context)
    const numbers = await listGstNumbers(context.tx)
    return { numbers, defaultId: numbers.find((n) => n.isDefault)?.id ?? null }
  }),

  settings: {
    get: can(permissions.SETTINGS_READ).handler(async ({ context }) => {
      await requireInstalled(context)
      const settings = await loadSettings(context.tx, context.scope.storeId)
      const urls = await mediaUrls(context.tx, [settings.logoMediaId, settings.signatureMediaId])
      const urlOf = (id: string | null) => (id ? (urls.get(id) ?? null) : null)
      return {
        settings,
        storeName: await storeName(context.tx, context.scope.storeId),
        storeGstin: await storeGstin(context.tx, context.scope.storeId),
        media: { logo: urlOf(settings.logoMediaId), signature: urlOf(settings.signatureMediaId) },
      }
    }),
    save: can(permissions.SETTINGS_MANAGE)
      .input(z.unknown())
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const parsed = InvoiceSettingsSchema.safeParse(input)
        if (!parsed.success) {
          throw new ORPCError('BAD_REQUEST', {
            message: parsed.error.issues[0]?.message ?? 'Invalid settings',
            data: {
              issues: parsed.error.issues.map((i) => ({
                path: i.path.join('.'),
                message: i.message,
              })),
            },
          })
        }
        return saveSettings(context.tx, context.scope.storeId, parsed.data)
      }),
  },

  /** Delivery challans: the paper for goods sent free (`./gst-invoices-challans`). */
  challans: challanProcedures,

  /** Documents, delivery challans and refunds for the order card. */
  forOrder: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      const docs = await documentsForOrder(context.tx, input.orderId)
      const refunds = await orderRefunds(context.tx, input.orderId)
      const settings = await loadSettings(context.tx, context.scope.storeId)
      return {
        documents: docs.map((d) => ({
          id: d.id,
          kind: d.kind,
          number: d.number,
          status: d.status,
          reportedPeriod: d.reportedPeriod,
          refundId: d.refundId,
          totalPaise: d.totalPaise,
          buyerGstin: d.buyerGstin,
          pdfStatus: d.pdfStatus,
          pdfError: d.pdfError,
          source: d.source,
          issuedAt: d.issuedAt,
          invoiceDate: d.invoiceDate,
        })),
        challans: await challansForOrder(context.tx, input.orderId),
        refunds,
        enabled: {
          tax_invoice: settings.documents.tax_invoice.enabled,
          credit_note: settings.documents.credit_note.enabled,
          packing_slip: settings.documents.packing_slip.enabled,
          order_confirmation: settings.documents.order_confirmation.enabled,
        },
      }
    }),

  /** Packing slips and order confirmations: unnumbered, issued on the spot. */
  issue: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid(), kind: z.enum(['packing_slip', 'order_confirmation']) }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const { row } = await issueDocument(
          context.tx,
          context.scope.storeId,
          input.orderId,
          input.kind,
        )
        const done = await renderAndStore(renderDeps(context), row.id)
        return { id: done.id, number: done.number }
      } catch (err) {
        asOrpc(err)
      }
    }),

  /** "Generate GST invoice": queue and issue one order at once (`./gst-invoices-order-actions`). */
  generate: generateInvoice,
  /** "Email invoice to customer": the order's issued invoice PDFs to its email (`./gst-invoices-order-actions`). */
  emailInvoice: emailOrderInvoice,
  /** "Send a test copy to me": the invoice PDF to the signed-in member only (`./gst-invoices-order-actions`). */
  emailTestCopy,

  queue: {
    /** One page of the queue: search, filters, sort and the Ready / Needs fixing views. */
    list: queueList,
    /**
     * The four figures above the queue: issued this month and its taxable value, credit notes
     * this month, and the next invoice number with the day its series starts again.
     */
    stats: can(permissions.ORDERS_READ)
      .input(z.object({ gstRegistrationId: Gst }).optional())
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const picked = input?.gstRegistrationId
        // Counts follow the picker (all GSTINs when none is picked); the next number is one GSTIN's.
        const numberGst = await gstScope(context, picked)
        return queueStats(context.tx, context.scope.storeId, picked, numberGst)
      }),
    /** Add orders by hand, or the Orders list's bulk action (`./gst-invoices-order-actions`). */
    add: addToQueue,
    /** "Already invoiced", and its undo while the month is not filed (`./gst-invoices-record`). */
    recordExternal,
    /** Bulk "Mark as already invoiced" without details, from the ticked Queue rows. */
    recordExternalMany,
    undoExternal,
    remove: can(permissions.ORDERS_WRITE)
      .input(z.object({ ids: z.array(z.uuid()).min(1).max(BULK_MAX) }))
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        queueChanged(context)
        return { removed: await removeFromQueue(context.tx, input.ids) }
      }),
    /** The numbers a batch would get, in the order it would get them. Nothing is written. */
    preview: can(permissions.ORDERS_READ)
      .input(IssueBatch)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        try {
          return await issueDrafts(context.tx, context.scope.storeId, input.items, {
            commit: false,
          })
        } catch (err) {
          asOrpc(err)
        }
      }),
    /** Review, Issue: numbers are assigned here and never change afterwards. */
    issue: can(permissions.ORDERS_WRITE)
      .input(IssueBatch)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        queueChanged(context)
        try {
          const plan = await issueDrafts(context.tx, context.scope.storeId, input.items, {
            commit: true,
          })
          // PDFs render in the worker so a large batch returns at once. After commit: a worker
          // that ran first read the queued draft and stored its PDF, with no number (#1784).
          const jobs = context.appJobs
          if (jobs) {
            context.afterCommit(async () => {
              for (const p of plan) {
                await enqueueAppJob(
                  jobs,
                  {
                    storeId: context.scope.storeId,
                    pluginId: GST_INVOICES_ID,
                    name: 'render',
                    data: { invoiceId: p.id },
                  },
                  `render:${p.id}`,
                )
              }
            })
          }
          return plan
        } catch (err) {
          asOrpc(err)
        }
      }),
  },

  /** Cancel an issued invoice that has not been reported in a filed GSTR-1. */
  cancel: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid(), reason: z.string().trim().min(3).max(200) }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      queueChanged(context)
      try {
        const row = await cancelInvoice(context.tx, input.id, input.reason)
        return { id: row.id, number: row.number }
      } catch (err) {
        asOrpc(err)
      }
    }),

  /** GST return months, filed and closed per GST number (GSTR-1 is filed per GSTIN). */
  periods: {
    list: can(permissions.ORDERS_READ)
      .input(z.object({ gstRegistrationId: Gst }).optional())
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const gst = await gstScope(context, input?.gstRegistrationId)
        return listPeriods(context.tx, context.scope.storeId, gst)
      }),
    setFiled: can(permissions.SETTINGS_MANAGE)
      .input(z.object({ period: Period, filed: z.boolean(), gstRegistrationId: Gst }))
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const gst = await gstScope(context, input.gstRegistrationId)
        await markFiled(context.tx, context.scope.storeId, input.period, input.filed, gst)
        return { ok: true }
      }),
    setClosed: can(permissions.SETTINGS_MANAGE)
      .input(z.object({ period: Period, closed: z.boolean(), gstRegistrationId: Gst }))
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const gst = await gstScope(context, input.gstRegistrationId)
        await setClosed(context.tx, context.scope.storeId, input.period, input.closed, gst)
        return { ok: true }
      }),
  },

  /** The Returns tab: GSTR-1 JSON and the GSTR-3B summary per GSTIN and month. */
  returns: returnsProcedures,

  /** The next number each series will print this financial year, for the settings preview. */
  seriesNext,
  series: seriesProcedures,

  regenerate: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        id: z.uuid(),
        buyerGstin: z.string().trim().max(15).nullable().optional(),
        exportDetails: z
          .object({
            portCode: z.string().trim().max(10).nullable().optional(),
            shippingBillNumber: z.string().trim().max(20).nullable().optional(),
            shippingBillDate: z.iso.date().nullable().optional(),
            currency: z.string().trim().length(3).nullable().optional(),
            exchangeRate: z.number().positive().nullable().optional(),
          })
          .optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const row = await regenerateKeepingEdits(context.tx, context.scope.storeId, input.id, {
          buyerGstin: input.buyerGstin,
          exportDetails: input.exportDetails
            ? Object.fromEntries(
                Object.entries(input.exportDetails).filter(([, v]) => v !== undefined),
              )
            : undefined,
        })
        if (row.status === 'draft') return { id: row.id, number: row.number }
        const done = await renderAndStore(renderDeps(context), row.id)
        return { id: done.id, number: done.number }
      } catch (err) {
        asOrpc(err)
      }
    }),

  creditNote: can(permissions.ORDERS_REFUND)
    .input(z.object({ refundId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      const issued =
        (await issueCreditNotes(context.tx, context.scope.storeId, input.refundId).catch(asOrpc)) ??
        []
      if (issued.length === 0) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'Issue the tax invoice first; a credit note reverses an invoice.',
        })
      }
      // A refund on an order billed in parcels makes one credit note per GST number.
      const done = []
      for (const note of issued) done.push(await renderAndStore(renderDeps(context), note.row.id))
      const [first] = done
      return { id: first?.id ?? '', number: first?.number ?? null }
    }),

  /** The Invoices list: search, filters, sort and paging (`./gst-invoices-lists`). */
  list: documentList,
  listIds: documentListIds,

  ...invoiceFixProcedures,
  ...invoiceEditProcedures,
  ...fileProcedures,
  /** "Make PDF" on an invoice recorded from outside Koomerce (gst-invoices-record.ts). */
  recordedPdfCheck: recordedPdfCheckProcedure,
  makeRecordedPdf: makeRecordedPdfProcedure,

  /** Queue an email of each document to its buyer; poll `batch` for progress. */
  bulkEmail: can(permissions.ORDERS_WRITE)
    .use(heavy('bulk'))
    .input(Selection)
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      if (!context.appJobs)
        throw new ORPCError('SERVICE_UNAVAILABLE', {
          message: 'The worker queue is not configured',
        })
      // Recorded invoices (issued outside Koomerce) have no PDF to email.
      const ids = (await documentsByIds(context.tx, await selectedIds(context, input)))
        .filter(hasPdf)
        .map((r) => r.id)
      const batch = await createEmailBatch(context.tx, context.scope.storeId, ids.length)
      // One job per 20 documents so progress moves and a failure retries a small slice.
      for (let i = 0; i < ids.length; i += 20) {
        await enqueueAppJob(context.appJobs, {
          storeId: context.scope.storeId,
          pluginId: GST_INVOICES_ID,
          name: 'email',
          data: { batchId: batch.id, ids: ids.slice(i, i + 20) },
        })
      }
      return { batchId: batch.id, total: ids.length }
    }),

  batch: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const b = await emailBatch(context.tx, input.id)
      if (!b) throw new ORPCError('NOT_FOUND', { message: 'Batch not found' })
      return {
        total: b.total,
        sent: b.sent,
        failed: b.failed,
        errors: (b.errors as string[]).slice(-5),
      }
    }),

  /** One GST number's GSTR-1 CSVs for [from, to) as a zip, one file per table. */
  gstr1: can(permissions.ORDERS_READ)
    .input(z.object({ from: z.coerce.date(), to: z.coerce.date(), gstRegistrationId: Gst }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      const gst = await gstScope(context, input.gstRegistrationId)
      const out = await gstr1ForPeriod(context.tx, input.from, input.to, gst)
      const enc = new TextEncoder()
      const files = Object.entries(out).map(([name, body]) => ({
        name: `${name}.csv`,
        bytes: enc.encode(body),
      }))
      // Named after the GSTIN it is for: a store with several files one GSTR-1 each.
      const issuer = await documentIssuer(context.tx, gst)
      const name = issuer ? `gstr1-${issuer.gstin}.zip` : 'gstr1.zip'
      return file(zipFiles(files), name, 'application/zip')
    }),

  /** One document with its status, for the invoice page. */
  get: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      const [row] = await documentsByIds(context.tx, [input.id])
      if (!row) throw new ORPCError('NOT_FOUND', { message: 'Document not found' })
      return {
        id: row.id,
        orderId: row.orderId,
        kind: row.kind,
        status: row.status,
        number: row.number,
        seriesId: row.seriesId,
        invoiceDate: row.invoiceDate,
        reportedPeriod: row.reportedPeriod,
        cancelReason: row.cancelReason,
        pdfStatus: row.pdfStatus,
        source: row.source,
        snapshot: DocumentSnapshotSchema.parse(row.snapshot),
        /** Where "Email to buyer" sends it (the order's email); `null` disables the button. */
        buyerEmail: await orderEmail(context.tx, row.orderId),
      }
    }),

  /** Snapshot of a document, for the admin to show what was printed. */
  snapshot: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const [row] = await documentsByIds(context.tx, [input.id])
      if (!row) throw new ORPCError('NOT_FOUND', { message: 'Document not found' })
      return DocumentSnapshotSchema.parse(row.snapshot)
    }),
}
