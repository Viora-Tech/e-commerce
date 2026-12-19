/**
 * The GST invoices procedures behind its order actions (developer docs, Plugins, "Order
 * actions"): adding orders to the invoice queue, "Generate GST invoice" and "Email invoice to
 * customer", plus the invoice page's "Send a test copy to me". Split out of `./gst-invoices.ts`,
 * which mounts them as `gstInvoices.queue.add`, `gstInvoices.generate`, `gstInvoices.emailInvoice`
 * and `gstInvoices.emailTestCopy`.
 */
import { siteConfig } from '@commerce/config/site'
import { enqueueAppJob, permissions } from '@commerce/core'
import {
  defaultInvoiceDate,
  documentsByIds,
  enqueueOrderParcels,
  GST_INVOICES_ID,
  hasPdf,
  InvoiceError,
  invoicesToEmail,
  isCancelledOrder,
  issueDrafts,
  issuedInvoiceIds,
  isTestOrder,
  refreshInvoiceGst as refreshFromProducts,
  renderAndStore,
  soldOnlyGiftCards,
} from '@commerce/plugin-gst-invoices/server'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { BULK_MAX, can, heavy } from '../procedures'
import { createEmailBatch, orderIdsByNumber } from '../services/gst-invoices.service'
import { asOrpc, queueChanged, renderDeps, requireInstalled } from './gst-invoices-context'
import { Selection, selectedIds } from './gst-invoices-selection'

/** Add orders by hand, e.g. a pre-order the merchant wants invoiced now. */
export const addToQueue = can(permissions.ORDERS_WRITE)
  .input(
    z.object({
      orderIds: z.array(z.uuid()).max(100).default([]),
      orderNumbers: z.array(z.number().int().positive()).max(100).default([]),
      /**
       * The Orders list's bulk "Add to invoice queue": skip test-mode, cancelled and
       * gift-card-only orders (which never get a tax invoice) and count them, instead of
       * failing the batch.
       */
      skipIneligible: z.boolean().default(false),
    }),
  )
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    queueChanged(context)
    try {
      const byNumber = await orderIdsByNumber(context.tx, input.orderNumbers)
      let added = 0
      let skipped = 0
      /* Orders that added nothing because their invoice was already there (queued by payment
         or fulfilment, or issued): counted, so the toast accounts for every order selected. */
      let alreadyQueued = 0
      let alreadyInvoiced = 0
      for (const orderId of [...input.orderIds, ...byNumber.ids]) {
        if (
          input.skipIneligible &&
          ((await isTestOrder(context.tx, orderId)) ||
            (await isCancelledOrder(context.tx, orderId)) ||
            (await soldOnlyGiftCards(context.tx, orderId)))
        ) {
          skipped += 1
          continue
        }
        const queued = await enqueueOrderParcels(
          context.tx,
          context.scope.storeId,
          orderId,
          'manual',
        )
        // One draft per parcel; a split order adds one per GSTIN.
        const created = queued.filter((q) => q.created).length
        added += created
        if (created === 0 && queued.length > 0) {
          if (queued.every((q) => q.row.status === 'issued')) alreadyInvoiced += 1
          else alreadyQueued += 1
        }
      }
      return { added, skipped, alreadyQueued, alreadyInvoiced, missing: byNumber.missing }
    } catch (err) {
      asOrpc(err)
    }
  })

/**
 * "Generate GST invoice" (the order's More actions and row menu): queue the order's tax invoice
 * (one per parcel) and issue it straight away, dated when the goods left or today. An order
 * already invoiced returns its numbers; a test order is refused, as in the queue.
 */
export const generateInvoice = can(permissions.ORDERS_WRITE)
  .input(z.object({ orderId: z.uuid() }))
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    queueChanged(context)
    try {
      const queued = await enqueueOrderParcels(
        context.tx,
        context.scope.storeId,
        input.orderId,
        'manual',
      )
      const drafts = queued.filter((q) => q.row.status === 'draft')
      const alreadyIssued = queued.flatMap((q) =>
        q.row.status === 'issued' && q.row.number ? [q.row.number] : [],
      )
      const plan = drafts.length
        ? await issueDrafts(
            context.tx,
            context.scope.storeId,
            drafts.map((q) => ({ id: q.row.id, invoiceDate: defaultInvoiceDate(q.row) })),
            { commit: true },
          )
        : []
      // PDFs render in the worker, as for a queue batch, once the issue is saved (#1784).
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
      // Ids too, so the admin's toast can open or download what was issued (issue 1009).
      const invoices = [
        ...queued.flatMap((q) =>
          q.row.status === 'issued' && q.row.number ? [{ id: q.row.id, number: q.row.number }] : [],
        ),
        ...plan.map((p) => ({ id: p.id, number: p.number })),
      ]
      return { issued: plan.map((p) => p.number), alreadyIssued, invoices }
    } catch (err) {
      asOrpc(err)
    }
  })

/**
 * "Email invoice to customer" (the order's More actions and row menu, once it is invoiced): the
 * order's issued invoice PDFs (one per parcel) go to the order's email through the `email` job,
 * the same one as the Invoices list's bulk Email, which notes each send on the order's timeline.
 */
export const emailOrderInvoice = can(permissions.ORDERS_WRITE)
  .input(z.object({ orderId: z.uuid() }))
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    const jobs = context.appJobs
    if (!jobs) {
      throw new ORPCError('SERVICE_UNAVAILABLE', { message: 'The worker queue is not configured' })
    }
    try {
      const rows = await invoicesToEmail(context.tx, input.orderId)
      const { storeId } = context.scope
      const batch = await createEmailBatch(context.tx, storeId, rows.length)
      const data = {
        batchId: batch.id,
        ids: rows.map((r) => r.id),
        author: context.session.user.email,
      }
      // The job reads the batch row, so it is queued once that is saved.
      context.afterCommit(async () => {
        await enqueueAppJob(jobs, { storeId, pluginId: GST_INVOICES_ID, name: 'email', data })
      })
      return { batchId: batch.id, numbers: rows.flatMap((r) => (r.number ? [r.number] : [])) }
    } catch (err) {
      asOrpc(err)
    }
  })

/**
 * "Send a test copy to me" on the invoice page: the same invoice email and PDF, sent only to the
 * signed-in member's own address (never the buyer), labelled a test copy, and not noted on the
 * order. The page watches the returned batch like "Email to buyer".
 */
export const emailTestCopy = can(permissions.ORDERS_WRITE)
  .use(heavy('bulk'))
  .input(z.object({ id: z.uuid() }))
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    const jobs = context.appJobs
    if (!jobs) {
      throw new ORPCError('SERVICE_UNAVAILABLE', { message: 'The worker queue is not configured' })
    }
    const to = context.session.user.email?.trim()
    if (!to) throw new ORPCError('BAD_REQUEST', { message: 'Your account has no email address' })
    const [row] = await documentsByIds(context.tx, [input.id])
    if (!row) throw new ORPCError('NOT_FOUND', { message: 'Invoice not found' })
    if (!hasPdf(row)) {
      throw new ORPCError('BAD_REQUEST', {
        message: `This invoice has no PDF. An invoice recorded from outside ${siteConfig.brand.name} has none.`,
      })
    }
    const { storeId } = context.scope
    const batch = await createEmailBatch(context.tx, storeId, 1)
    const data = { batchId: batch.id, ids: [row.id], testTo: to }
    // The job reads the batch row, so it is queued once that is saved.
    context.afterCommit(async () => {
      await enqueueAppJob(jobs, { storeId, pluginId: GST_INVOICES_ID, name: 'email', data })
    })
    return { batchId: batch.id, to }
  })

/** The issued tax invoices of the orders selected in Orders, for its bulk Print invoices. */
const invoicesForOrders = can(permissions.ORDERS_READ)
  .input(z.object({ orderIds: z.array(z.uuid()).min(1).max(BULK_MAX) }))
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    return { ids: await issuedInvoiceIds(context.tx, input.orderIds) }
  })

/**
 * "Recalculate GST from products" on an unfiled tax invoice, queued or issued: the order's
 * lines take their products' GST and HSN as they are now, and the invoice is rebuilt under the
 * same number and date (a queued one stays queued, and its PDF is drawn when it is issued).
 * Once reported in GSTR-1 it is locked; a credit note is the way then.
 */
const refreshInvoiceGst = can(permissions.ORDERS_WRITE)
  .input(z.object({ id: z.uuid() }))
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    try {
      const { row, changedLines } = await refreshFromProducts(
        context.tx,
        context.scope.storeId,
        input.id,
      )
      const done = row.status === 'draft' ? row : await renderAndStore(renderDeps(context), row.id)
      return { id: done.id, number: done.number, changedLines }
    } catch (err) {
      asOrpc(err)
    }
  })

/**
 * "Recalculate GST" on the Invoices list: the same rebuild for every selected document it can
 * take (tax invoices not yet in GSTR-1). Others are skipped and counted, never an error,
 * so one filed invoice in the selection does not stop the rest.
 */
const bulkRefreshInvoiceGst = can(permissions.ORDERS_WRITE)
  .input(Selection)
  .handler(async ({ context, input }) => {
    await requireInstalled(context)
    const ids = await selectedIds(context, input)
    let updated = 0
    let unchanged = 0
    let skipped = 0
    for (const id of ids) {
      try {
        const { row, changedLines } = await refreshFromProducts(
          context.tx,
          context.scope.storeId,
          id,
        )
        if (changedLines === 0) {
          unchanged++
          continue
        }
        if (row.status !== 'draft') await renderAndStore(renderDeps(context), row.id)
        updated++
      } catch (err) {
        if (err instanceof InvoiceError) skipped++
        else throw err
      }
    }
    return { updated, unchanged, skipped }
  })

/** Mounted on `gstInvoices` in one line, so that router stays within the file-size sweep. */
export const invoiceFixProcedures = {
  forOrders: invoicesForOrders,
  refreshGst: refreshInvoiceGst,
  bulkRefreshGst: bulkRefreshInvoiceGst,
}
