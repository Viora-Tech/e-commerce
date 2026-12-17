import { order, orderLine, returnRequest, type StoreTx, store } from '@commerce/db'
import {
  counterYear,
  type DocumentSnapshot,
  DocumentSnapshotSchema,
  financialYear,
  formatSeriesNumber,
  isEligible,
  pickSeries,
} from '@commerce/invoices'
import { and, eq, inArray, sql } from 'drizzle-orm'
import {
  existing,
  InvoiceError,
  type InvoiceRow,
  insertDocument,
  liveDocuments,
  loadSettings,
  orderSnapshot,
  seriesContextOf,
  totalsColumns,
  writeLines,
} from './issue'
import { latestIssuedDate, peekNext, startOfIstDay } from './next-number'
import { takeNumber } from './numbers'
import { invoiceParcels } from './parcels'
import { assertPeriodOpen, PeriodError } from './periods'
import { alreadyInvoicedDraft, queueConditions } from './queue-list'
import { gstToken, orderIssuer } from './registration'
import { invoice, invoiceSettings } from './schema'

export {
  alreadyInvoicedDraft,
  listQueue,
  type QueueFilter,
  queueConditions,
  queuedInvoiceDrafts,
} from './queue-list'

/**
 * The invoice queue. Orders wait here as unnumbered drafts; a GST number is
 * assigned only when the merchant issues, in the order of the invoice dates
 * they confirm. Nothing ties a number to the order id or the order date, so
 * pre-orders and late dispatches never force renumbering.
 */

export type QueueReason = 'paid' | 'fulfilled' | 'manual'

/**
 * Gift card sales are vouchers under GST: no supply of goods at issue, tax is
 * due on redemption (on the order that spends the card). Checkout keeps gift
 * cards in orders of their own, so such an order is never invoiced.
 */
export async function soldOnlyGiftCards(tx: StoreTx, orderId: string): Promise<boolean> {
  const lines = await tx
    .select({ giftCard: orderLine.giftCard })
    .from(orderLine)
    .where(eq(orderLine.orderId, orderId))
  return lines.length > 0 && lines.every((l) => l.giftCard)
}

/**
 * A test-mode order (paid on a gateway's test keys, `order.is_test`) moved no real money:
 * it never takes a GST number, never enters the queue and never appears in GST exports.
 */
export async function isTestOrder(tx: StoreTx, orderId: string): Promise<boolean> {
  const [o] = await tx.select({ isTest: order.isTest }).from(order).where(eq(order.id, orderId))
  return o?.isTest === true
}

/** True when the order exists and belongs to `storeId` (checked by column, not only by RLS). */
async function orderInStore(tx: StoreTx, storeId: string, orderId: string): Promise<boolean> {
  const [o] = await tx
    .select({ id: order.id })
    .from(order)
    .where(and(eq(order.id, orderId), eq(order.storeId, storeId)))
  return o !== undefined
}

/** A cancelled order supplied nothing: it never waits in the queue for a tax invoice. */
export async function isCancelledOrder(tx: StoreTx, orderId: string): Promise<boolean> {
  const [o] = await tx.select({ status: order.status }).from(order).where(eq(order.id, orderId))
  return o?.status === 'cancelled'
}

/**
 * The free order that sends the new item of an exchange or a warranty claim (Orders → Returns).
 * Whether it needs a GST paper is the owner's accountant's call, so none is queued by itself;
 * staff can still add it by hand. (An exchange draft made from an ordinary return is unchanged.)
 */
export async function isExchangeOrder(tx: StoreTx, orderId: string): Promise<boolean> {
  const [r] = await tx
    .select({ id: returnRequest.id })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.exchangeOrderId, orderId),
        inArray(returnRequest.kind, ['exchange', 'warranty']),
      ),
    )
    .limit(1)
  return r !== undefined
}

const CANCELLED_ORDER_MESSAGE =
  'This order is cancelled, so nothing was supplied and it gets no GST invoice.'

const TEST_ORDER_MESSAGE =
  'This is a test order (paid with the payment gateway in test mode). No real money moved, so it gets no GST invoice.'

/** Orders tagged as pre-orders (tag set in settings) are invoiced at dispatch. */
export async function isPreorder(tx: StoreTx, orderId: string, tag: string): Promise<boolean> {
  const [o] = await tx.select({ tags: order.tags }).from(order).where(eq(order.id, orderId))
  return (o?.tags ?? []).some((t) => t.trim().toLowerCase() === tag)
}

/**
 * Put an order in the queue when the rule says it is due (or when the
 * merchant adds it by hand): one draft per parcel, each under its parcel's
 * GSTIN (parcels.ts). Idempotent: a parcel has at most one live tax invoice,
 * draft or issued. A dispatch on an existing draft records the dispatch date,
 * which becomes the default invoice date. Returns every parcel's invoice; empty
 * when the order is not due yet or sold only gift cards.
 */
export async function enqueueOrderParcels(
  tx: StoreTx,
  storeId: string,
  orderId: string,
  reason: QueueReason,
  at: Date = new Date(),
): Promise<{ row: InvoiceRow; created: boolean }[]> {
  // The order must be this store's: a foreign key check ignores RLS, so without this an event
  // carrying another store's order id queued a draft that could never be issued (10 Dec 2026,
  // a Claw Gears order in Waimers' queue).
  if (!(await orderInStore(tx, storeId, orderId))) {
    if (reason === 'manual') throw new InvoiceError('order_not_found', `order ${orderId} not found`)
    return []
  }
  if (await isTestOrder(tx, orderId)) {
    if (reason === 'manual') throw new InvoiceError('invalid', TEST_ORDER_MESSAGE)
    return []
  }
  if (await isCancelledOrder(tx, orderId)) {
    if (reason === 'manual') throw new InvoiceError('invalid', CANCELLED_ORDER_MESSAGE)
    return []
  }
  if (reason !== 'manual' && (await isExchangeOrder(tx, orderId))) return []
  const settings = await loadSettings(tx, storeId)
  if (await soldOnlyGiftCards(tx, orderId)) {
    if (reason === 'manual') {
      throw new InvoiceError(
        'invalid',
        'This order only sold gift cards. A gift card is a voucher: GST is charged when it is redeemed, so there is no tax invoice at sale.',
      )
    }
    return []
  }
  const parcels = await invoiceParcels(tx, storeId, orderId)
  // An order with no parcel at all (nothing to ship) is still invoiced as a whole.
  const targets: { id: string | null; gstRegistrationId: string | null }[] = parcels.length
    ? parcels
    : [{ id: null, gstRegistrationId: null }]
  let due: boolean | null = null
  const isDue = async () => {
    if (reason === 'manual') {
      if (!settings.documents.tax_invoice.enabled) {
        throw new InvoiceError(
          'disabled',
          'Tax invoices are switched off in the GST invoices settings',
        )
      }
      return true
    }
    const pre = await isPreorder(tx, orderId, settings.preorderTag)
    return isEligible(settings, reason, pre)
  }
  const results: { row: InvoiceRow; created: boolean }[] = []
  for (const parcel of targets) {
    const prior = await existing(tx, orderId, 'tax_invoice', parcel.id)
    if (prior) {
      if (reason === 'fulfilled' && prior.status === 'draft' && !prior.dispatchedAt) {
        const [row] = await tx
          .update(invoice)
          .set({ dispatchedAt: at, eligibleAt: prior.eligibleAt ?? at, updatedAt: new Date() })
          .where(eq(invoice.id, prior.id))
          .returning()
        results.push({ row: row ?? prior, created: false })
      } else {
        results.push({ row: prior, created: false })
      }
      continue
    }
    // Invoiced before it had parcels (one invoice for the whole order), or this target is the
    // whole order and a parcel's invoice is issued: the goods are billed, no second draft.
    const billed = parcel.id
      ? await existing(tx, orderId, 'tax_invoice', null)
      : ((await liveDocuments(tx, orderId, 'tax_invoice')).find((d) => d.status === 'issued') ??
        null)
    if (billed?.status === 'issued') {
      results.push({ row: billed, created: false })
      continue
    }
    due ??= await isDue()
    if (!due) continue
    const issuer = await orderIssuer(tx, orderId, parcel.gstRegistrationId)
    const draft = await orderSnapshot(
      tx,
      storeId,
      orderId,
      'tax_invoice',
      null,
      at,
      settings,
      undefined,
      null,
      issuer,
      parcel.id,
    )
    const row = await insertDocument(tx, storeId, draft, {
      gstRegistrationId: issuer?.id ?? null,
      fulfillmentOrderId: parcel.id,
      status: 'draft',
      eligibleAt: at,
      dispatchedAt: reason === 'fulfilled' ? at : null,
    })
    if (row) {
      results.push({ row, created: true })
      continue
    }
    const raced = await existing(tx, orderId, 'tax_invoice', parcel.id)
    if (raced) results.push({ row: raced, created: false })
  }
  return results
}

/** `enqueueOrderParcels` for an order with one parcel: its invoice, or null when not due. */
export async function enqueueOrder(
  tx: StoreTx,
  storeId: string,
  orderId: string,
  reason: QueueReason,
  at: Date = new Date(),
): Promise<{ row: InvoiceRow; created: boolean } | null> {
  const [first] = await enqueueOrderParcels(tx, storeId, orderId, reason, at)
  return first ?? null
}

/** Take an order out of the queue. Only drafts: an issued number is never deleted. */
export async function removeFromQueue(tx: StoreTx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0
  const gone = await tx
    .delete(invoice)
    .where(and(inArray(invoice.id, [...ids]), eq(invoice.status, 'draft')))
    .returning({ id: invoice.id })
  return gone.length
}

/** The default date for a draft: when the goods left, else today. */
export const defaultInvoiceDate = (row: Pick<InvoiceRow, 'dispatchedAt'>, now = new Date()) =>
  row.dispatchedAt ?? now

export type IssueItem = { id: string; invoiceDate: Date }
export type IssuePlan = { id: string; number: string; invoiceDate: Date }[]

/**
 * Number a batch of drafts. Items are sorted by invoice day; drafts on the same
 * day are numbered in order-number order (#2401 before #2402), whatever order
 * they were packed in (the only reshuffle allowed, since none has a number yet). A date before the latest
 * issued invoice in its series is refused: numbers must run in date order.
 * With `commit` false nothing is written and the numbers are a preview.
 */
export async function issueDrafts(
  tx: StoreTx,
  storeId: string,
  items: readonly IssueItem[],
  opts: { commit: boolean; now?: Date },
): Promise<IssuePlan> {
  const now = opts.now ?? new Date()
  const rows = items.length
    ? await tx
        .select()
        .from(invoice)
        .where(
          inArray(
            invoice.id,
            items.map((i) => i.id),
          ),
        )
    : []
  const byId = new Map(rows.map((r) => [r.id, r]))
  // A draft whose goods an issued invoice already bills is never numbered (`alreadyInvoicedDraft`).
  const stale = rows.length
    ? await tx
        .select({ id: invoice.id })
        .from(invoice)
        .where(and(inArray(invoice.id, [...byId.keys()]), alreadyInvoicedDraft()))
    : []
  if (stale.length > 0) {
    throw new InvoiceError(
      'invalid',
      'This order already has an issued GST invoice for these goods, so it is not issued again.',
    )
  }
  // Order numbers, so one day's invoices are numbered in order-number order, not packing order.
  const orderIds = [...new Set(rows.map((r) => r.orderId))]
  const orderNumbers = new Map(
    orderIds.length
      ? (
          await tx
            .select({ id: order.id, number: order.number })
            .from(order)
            .where(inArray(order.id, orderIds))
        ).map((o) => [o.id, o.number])
      : [],
  )
  const numberOf = (id: string) => {
    const row = byId.get(id)
    return row ? (orderNumbers.get(row.orderId) ?? 0) : 0
  }
  const ordered = items
    .map((item, index) => ({ ...item, index }))
    .sort(
      (a, b) =>
        startOfIstDay(a.invoiceDate).getTime() - startOfIstDay(b.invoiceDate).getTime() ||
        numberOf(a.id) - numberOf(b.id) ||
        a.invoiceDate.getTime() - b.invoiceDate.getTime() ||
        a.index - b.index,
    )
  const settings = await loadSettings(tx, storeId)

  // Serialise batches per store so two reviewers never interleave numbers.
  if (opts.commit) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`gst-invoices:issue:${storeId}`}))`,
    )
  }
  // Keyed by GSTIN, series id and financial year: each runs on its own.
  const lastDate = new Map<string, Date | null>()
  const peek = new Map<string, number>()
  const plan: IssuePlan = []
  for (const item of ordered) {
    const row = byId.get(item.id)
    if (row?.kind !== 'tax_invoice' || row.status !== 'draft') {
      throw new InvoiceError('invalid', 'Only queued drafts can be issued')
    }
    if (await isTestOrder(tx, row.orderId)) throw new InvoiceError('invalid', TEST_ORDER_MESSAGE)

    if (item.invoiceDate.getTime() > now.getTime() + 60_000) {
      throw new InvoiceError('invalid', 'An invoice cannot be dated in the future')
    }
    // The parcel's GSTIN (the draft's own) numbers it, and that GSTIN's return month must be open.
    const issuer = await orderIssuer(tx, row.orderId, row.gstRegistrationId)
    const registrationId = issuer?.id ?? null
    try {
      await assertPeriodOpen(tx, storeId, item.invoiceDate, registrationId)
    } catch (err) {
      if (err instanceof PeriodError) throw new InvoiceError('closed', err.message)
      throw err
    }
    const draft = DocumentSnapshotSchema.parse(row.snapshot)
    checkRule46(draft)
    const doc = opts.commit
      ? await orderSnapshot(
          tx,
          storeId,
          row.orderId,
          'tax_invoice',
          null,
          item.invoiceDate,
          settings,
          row.buyerGstin,
          draft.exportSupply,
          issuer,
          row.fulfillmentOrderId,
        )
      : draft
    const series = pickSeries(settings.series, 'tax_invoice', seriesContextOf(doc))
    if (!series)
      throw new InvoiceError('invalid', `No invoice series matches order ${doc.order.name}`)
    const fy = financialYear(item.invoiceDate).startYear
    const key = `${registrationId ?? ''}:${series.id}:${fy}`
    if (!lastDate.has(key)) {
      lastDate.set(key, await latestIssuedDate(tx, registrationId, series.id, fy))
    }
    const latest = lastDate.get(key)
    if (latest && item.invoiceDate.getTime() < startOfIstDay(latest).getTime()) {
      throw new InvoiceError(
        'backdated',
        `Invoice dates must not go back past the last issued invoice (${latest.toISOString().slice(0, 10)})`,
      )
    }
    if (opts.commit) {
      const n = await takeNumber(
        tx,
        storeId,
        'tax_invoice',
        item.invoiceDate,
        settings,
        seriesContextOf(doc),
        issuer,
      )
      const issued = { ...doc, number: n.number }
      await tx
        .update(invoice)
        .set({
          status: 'issued',
          gstRegistrationId: n.gstRegistrationId,
          number: n.number,
          seriesId: n.seriesId,
          seq: n.seq,
          fyStartYear: n.fyStartYear,
          invoiceDate: item.invoiceDate,
          issuedAt: now,
          snapshot: issued,
          ...totalsColumns(issued),
          pdfStatus: 'pending',
          updatedAt: now,
        })
        .where(eq(invoice.id, row.id))
      await writeLines(tx, storeId, row.id, issued)
      plan.push({ id: row.id, number: n.number, invoiceDate: item.invoiceDate })
    } else {
      const year = counterYear(series, financialYear(item.invoiceDate))
      const counter = `${registrationId ?? ''}:${series.id}:${year}`
      const next = peek.get(counter) ?? (await peekNext(tx, registrationId, series.id, year))
      peek.set(counter, next + 1)
      plan.push({
        id: row.id,
        number: formatSeriesNumber(
          series,
          financialYear(item.invoiceDate),
          next,
          gstToken(issuer, settings),
        ),
        invoiceDate: item.invoiceDate,
      })
    }
    lastDate.set(key, item.invoiceDate)
  }
  return plan
}

/** Rule 46 proviso: B2C invoices of ₹50,000 or more need the buyer's name, delivery address and state. */
export const B2C_DETAIL_THRESHOLD_PAISE = 50_000_00

/** What rule 46 still needs on this document before it can be issued: empty when nothing. */
export function rule46Missing(doc: DocumentSnapshot): string[] {
  if (doc.buyer.gstin || doc.totals.totalPaise < B2C_DETAIL_THRESHOLD_PAISE) return []
  return [
    !doc.buyer.name.trim() || doc.buyer.name === 'Customer' ? 'name' : null,
    doc.buyer.address.length === 0 ? 'delivery address' : null,
    doc.buyer.state ? null : 'state',
  ].filter((m): m is string => m !== null)
}

export function checkRule46(doc: DocumentSnapshot): void {
  const missing = rule46Missing(doc)
  if (missing.length) {
    throw new InvoiceError(
      'invalid',
      `Order ${doc.order.name} is ₹50,000 or more to an unregistered buyer; add the buyer's ${missing.join(', ')} first`,
    )
  }
}

/**
 * Cancel an issued invoice or credit note. Allowed only until its month's GSTR-1 is marked
 * filed; after that the correction is a credit note. The number stays used
 * and shows as cancelled in Table 13.
 */
export async function cancelInvoice(
  tx: StoreTx,
  invoiceId: string,
  reason: string,
): Promise<InvoiceRow> {
  const [row] = await tx.select().from(invoice).where(eq(invoice.id, invoiceId))
  if (!row) throw new InvoiceError('not_found', 'Invoice not found')
  if ((row.kind !== 'tax_invoice' && row.kind !== 'credit_note') || row.status !== 'issued') {
    throw new InvoiceError('invalid', 'Only an issued tax invoice or credit note can be cancelled')
  }
  // Cancelling would free the parcel and the paid rule would queue the order again (23 Nov 2026).
  if (row.source === 'external' && !row.number) {
    throw new InvoiceError(
      'invalid',
      'This order was marked as already invoiced without details. Undo that instead to put it back in the queue.',
    )
  }
  if (row.reportedPeriod) {
    throw new InvoiceError(
      'locked',
      `${row.number} is reported in GSTR-1 for ${row.reportedPeriod}. Issue a credit note instead.`,
    )
  }
  // A credit note can go on its own; an invoice only once no live credit note stands against it.
  const notes = await liveDocuments(tx, row.orderId, 'credit_note')
  if (row.kind === 'tax_invoice' && notes.length) {
    throw new InvoiceError(
      'locked',
      `${row.number} has credit notes against it and cannot be cancelled`,
    )
  }
  const [updated] = await tx
    .update(invoice)
    .set({
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelReason: reason,
      updatedAt: new Date(),
    })
    .where(eq(invoice.id, invoiceId))
    .returning()
  if (!updated) throw new InvoiceError('not_found', 'Invoice not found')
  return updated
}

/** The app bar's one statement (`./app-bar`): queued tax invoices (when `count`) and the seller GSTIN. */
export async function queueBarRead(tx: StoreTx, storeId: string, count: boolean) {
  const waiting = count
    ? // The Queue page's own conditions with no filter picked, so "Queue N" is its row count.
      sql`(select count(*)::int from ${invoice} where ${and(eq(invoice.storeId, storeId), queueConditions({}))})`
    : sql`0`
  const [row] = await tx.execute<{ waiting: number; gstin: string | null }>(sql`
    select ${waiting} as waiting, coalesce(
      (select nullif(${invoiceSettings.settings}->'seller'->>'gstin', '') from ${invoiceSettings}
        where ${invoiceSettings.storeId} = ${storeId}),
      (select nullif(${store.gstin}, '') from ${store} where ${store.id} = ${storeId})) as gstin
  `)
  return { waiting: Number(row?.waiting ?? 0), gstin: row?.gstin ?? null }
}
