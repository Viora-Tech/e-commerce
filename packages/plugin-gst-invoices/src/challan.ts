/** SOURCE OF TRUTH: challanPlan, makeChallan, cancelChallan, challansForOrder, challanPdf
 * WHAT:  Delivery challans for an order (CGST rule 55, see @commerce/invoices challan.ts): what the
 *        dialog starts with, making one under the next DC number, its PDF, and cancelling it.
 * WHY:   Goods sent free, such as a warranty replacement, go without a GST invoice but still need
 *        a paper. Making one writes a `delivery_challan` row and its own counter, nothing else:
 *        no stock, payment, order status, invoice number or GST return changes.
 * WHERE: api routers/gst-invoices-challans.ts; which orders: challan-rules.ts.
 */
import { fulfillmentOrder, orderLine, returnRequest, type StoreTx, variant } from '@commerce/db'
import {
  buildChallan,
  CHALLAN_SERIES,
  ChallanSnapshotSchema,
  DELIVERY_CHALLAN,
  suggestedChallanValue,
} from '@commerce/invoices'
import { and, asc, eq, isNotNull, ne, sql } from 'drizzle-orm'
import { CHALLAN_REFUSALS, challanBlocks } from './challan-rules'
import { existing, InvoiceError, loadSettings, orderSnapshot } from './issue'
import { takeFromSeries } from './numbers'
import { orderIssuer } from './registration'
import { type RenderDeps, renderChallan } from './render'
import { deliveryChallan } from './schema'

export type ChallanRow = typeof deliveryChallan.$inferSelect

/** Refuses an order that gets no challan, in the words the admin shows. */
async function assertChallanAllowed(tx: StoreTx, storeId: string, orderId: string) {
  const block = (await challanBlocks(tx, storeId, [orderId])).get(orderId)
  if (block === undefined) throw new InvoiceError('order_not_found', 'Order not found')
  if (block) throw new InvoiceError('invalid', CHALLAN_REFUSALS[block])
}

/** The GSTIN the goods leave from: the parcel's warehouse, else the order's. */
async function challanIssuer(tx: StoreTx, orderId: string) {
  const [parcel] = await tx
    .select({ gstRegistrationId: fulfillmentOrder.gstRegistrationId })
    .from(fulfillmentOrder)
    .where(
      and(
        eq(fulfillmentOrder.orderId, orderId),
        ne(fulfillmentOrder.status, 'cancelled'),
        isNotNull(fulfillmentOrder.gstRegistrationId),
      ),
    )
    .limit(1)
  return orderIssuer(tx, orderId, parcel?.gstRegistrationId)
}

/** The order as a document (parties, goods, HSN, seller), and its variants' prices now. */
async function challanBase(tx: StoreTx, storeId: string, orderId: string, at: Date) {
  const issuer = await challanIssuer(tx, orderId)
  const settings = await loadSettings(tx, storeId)
  const base = await orderSnapshot(
    tx,
    storeId,
    orderId,
    'packing_slip',
    null,
    at,
    settings,
    undefined,
    null,
    issuer,
  )
  const prices = await tx
    .select({ id: orderLine.id, pricePaise: variant.pricePaise })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, orderId))
  return { issuer, base, listPrices: new Map(prices.map((p) => [p.id, p.pricePaise ?? 0])) }
}

/** What the dialog starts with. Refused like `makeChallan` when the order gets no challan. */
export async function challanPlan(tx: StoreTx, storeId: string, orderId: string) {
  await assertChallanAllowed(tx, storeId, orderId)
  const { base, listPrices } = await challanBase(tx, storeId, orderId, new Date())
  const [exchange] = await tx
    .select({ id: returnRequest.id })
    .from(returnRequest)
    .where(and(eq(returnRequest.exchangeOrderId, orderId), eq(returnRequest.kind, 'exchange')))
    .limit(1)
  return {
    suggestedValuePaise: suggestedChallanValue(base, listPrices),
    /** Goods whose HSN code is missing: the paper would print that column empty. */
    missingHsn: base.lines.filter((l) => !l.charge && !l.hsn).map((l) => l.description),
    /** Sent by a size or colour exchange (Orders > Returns), so not a warranty replacement. */
    exchange: exchange !== undefined,
    /** A tax invoice for this order still waits in the queue; a challan leaves it there. */
    inInvoiceQueue: (await existing(tx, orderId, 'tax_invoice'))?.status === 'draft',
  }
}

const liveChallan = async (tx: StoreTx, orderId: string): Promise<ChallanRow | undefined> => {
  const [row] = await tx
    .select()
    .from(deliveryChallan)
    .where(and(eq(deliveryChallan.orderId, orderId), eq(deliveryChallan.status, 'issued')))
  return row
}

/**
 * Makes the order's challan, or answers with the live one: two clicks or a retry after a lost
 * answer never take a second number. After a cancel the next one takes the next number.
 */
export async function makeChallan(
  tx: StoreTx,
  storeId: string,
  input: { orderId: string; reason: string; valuePaise: number; by: string | null; at?: Date },
): Promise<{ row: ChallanRow; created: boolean }> {
  const { orderId } = input
  // One maker per order at a time: the loser reads the winner's challan.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`gst-invoices:${orderId}:${DELIVERY_CHALLAN}`}))`,
  )
  const live = await liveChallan(tx, orderId)
  if (live) return { row: live, created: false }
  await assertChallanAllowed(tx, storeId, orderId)
  const at = input.at ?? new Date()
  const { issuer, base, listPrices } = await challanBase(tx, storeId, orderId, at)
  const taken = await takeFromSeries(tx, storeId, DELIVERY_CHALLAN, CHALLAN_SERIES, at, issuer)
  const [row] = await tx
    .insert(deliveryChallan)
    .values({
      storeId,
      orderId,
      gstRegistrationId: taken.gstRegistrationId,
      number: taken.number,
      fyStartYear: taken.fyStartYear,
      seq: taken.seq,
      snapshot: buildChallan({
        base,
        number: taken.number,
        issuedAt: at,
        reason: input.reason,
        valuePaise: input.valuePaise,
        listPrices,
      }),
      valuePaise: input.valuePaise,
      createdBy: input.by,
      issuedAt: at,
    })
    .returning()
  if (!row) throw new Error('challan insert returned nothing')
  return { row, created: true }
}

/** Cancels a challan. Its number stays used, as a cancelled invoice's does. Twice is fine. */
export async function cancelChallan(
  tx: StoreTx,
  id: string,
  by: string | null,
): Promise<ChallanRow> {
  await tx
    .update(deliveryChallan)
    .set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: by })
    .where(and(eq(deliveryChallan.id, id), eq(deliveryChallan.status, 'issued')))
  return getChallan(tx, id)
}

async function getChallan(tx: StoreTx, id: string): Promise<ChallanRow> {
  const [row] = await tx.select().from(deliveryChallan).where(eq(deliveryChallan.id, id))
  if (!row) throw new InvoiceError('not_found', 'Delivery challan not found')
  return row
}

/** The order's challans, oldest first, cancelled ones too. */
export async function challansForOrder(tx: StoreTx, orderId: string) {
  return tx
    .select({
      id: deliveryChallan.id,
      number: deliveryChallan.number,
      status: deliveryChallan.status,
      valuePaise: deliveryChallan.valuePaise,
      issuedAt: deliveryChallan.issuedAt,
    })
    .from(deliveryChallan)
    .where(eq(deliveryChallan.orderId, orderId))
    .orderBy(asc(deliveryChallan.issuedAt), asc(deliveryChallan.seq))
}

/** The stored paper again, under the same number and date: three copies, marked when cancelled. */
export async function challanPdf(
  deps: RenderDeps,
  id: string,
): Promise<{ name: string; bytes: Uint8Array }> {
  const row = await deps.inStore((tx) => getChallan(tx, id))
  const doc = ChallanSnapshotSchema.parse(row.snapshot)
  return {
    name: `${row.number.replace(/\//g, '-')}.pdf`,
    bytes: await renderChallan(deps, doc, row.status === 'cancelled'),
  }
}
