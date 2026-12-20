/** SOURCE OF TRUTH: inbound shipments (create, edit, delete, add and remove purchase orders)
 * — WHAT: one import consignment (Bill of Entry, container) that carries one or more
 * purchase orders; its charges split across all their lines. WHY: freight and customs are
 * billed per consignment, not per order, so the shared cost has to live above the orders.
 */
import { inboundShipment, newId, purchaseOrder, type StoreTx } from '@commerce/db'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { lockCostingGroup, recost } from './costing'
import { inboundTrackingUrl } from './inbound-tracking'
import { InventoryError, nextDocumentNumber } from './levels'
import { loadPurchaseOrder } from './purchase-orders'
import { receivePurchaseOrder } from './receiving'
import type { InboundShipmentInput } from './schemas'
import { syncShipmentArrival } from './shipment-arrival'
import { remainingOf } from './stock'

/**
 * Saves a shipment's details. It never makes a shipment delivered: that goes through
 * `receiveInboundShipment` ("Mark as delivered"), which puts the stock on its purchase orders
 * into stock first. A save that asks for delivered on a shipment that is not delivered yet is
 * refused, so a shipment can't show delivered with its stock still missing.
 */
export async function saveInboundShipment(
  tx: StoreTx,
  storeId: string,
  input: InboundShipmentInput,
): Promise<string> {
  if (input.status === 'delivered') {
    const [now] = input.id
      ? await tx
          .select({ status: inboundShipment.status })
          .from(inboundShipment)
          .where(eq(inboundShipment.id, input.id))
      : []
    if (now?.status !== 'delivered') {
      throw new InventoryError(
        'SHIPMENT_DELIVER_BY_RECEIVING',
        'Use "Mark as delivered" so the stock on its purchase orders is received',
        { storeId },
      )
    }
  }
  const trackingNumber = input.trackingNumber || null
  const fields = {
    carrier: input.carrier ?? null,
    trackingNumber,
    trackingUrl: inboundTrackingUrl(input.carrier, trackingNumber, input.trackingUrl),
    expectedAt: input.expectedAt ?? null,
    reference: input.reference || null,
    billOfEntryNo: input.billOfEntryNo || null,
    billOfEntryDate: input.billOfEntryDate ?? null,
    port: input.port || null,
    arrivedAt: input.arrivedAt ?? null,
    status: input.status,
    note: input.note || null,
    updatedAt: new Date(),
  }
  if (!input.id) {
    const id = newId()
    const number = await nextDocumentNumber(
      tx,
      storeId,
      'inbound_shipment',
      sql<number>`max(${inboundShipment.number})`,
      inboundShipment,
    )
    await tx.insert(inboundShipment).values({ id, storeId, number, ...fields })
    return id
  }
  const [before] = await tx
    .select({ carrier: inboundShipment.carrier, trackingNumber: inboundShipment.trackingNumber })
    .from(inboundShipment)
    .where(eq(inboundShipment.id, input.id))
  // A new tracking number has not been read yet.
  const retracked =
    before && (before.carrier !== fields.carrier || before.trackingNumber !== trackingNumber)
  const [row] = await tx
    .update(inboundShipment)
    .set(retracked ? { ...fields, trackedAt: null } : fields)
    .where(eq(inboundShipment.id, input.id))
    .returning({ id: inboundShipment.id })
  if (!row) {
    throw new InventoryError('SHIPMENT_NOT_FOUND', 'Inbound shipment not found', { storeId })
  }
  return row.id
}

async function findOrder(tx: StoreTx, storeId: string, id: string) {
  const [po] = await tx
    .select({
      id: purchaseOrder.id,
      status: purchaseOrder.status,
      shipmentId: purchaseOrder.inboundShipmentId,
    })
    .from(purchaseOrder)
    .where(eq(purchaseOrder.id, id))
  if (!po) throw new InventoryError('PO_NOT_FOUND', 'Purchase order not found', { storeId })
  return po
}

/**
 * Put a purchase order on this shipment (taking it off any other). The shipment's charges
 * now split across its lines too, so both groups are recosted.
 */
export async function attachPurchaseOrder(
  tx: StoreTx,
  storeId: string,
  shipmentId: string,
  purchaseOrderId: string,
): Promise<void> {
  const po = await findOrder(tx, storeId, purchaseOrderId)
  if (po.status === 'cancelled') {
    throw new InventoryError('PO_CANCELLED', 'This purchase order is cancelled', { storeId })
  }
  if (po.shipmentId === shipmentId) return
  await lockCostingGroup(tx, storeId, { inboundShipmentId: shipmentId })
  const previous = po.shipmentId
    ? await lockCostingGroup(tx, storeId, { inboundShipmentId: po.shipmentId })
    : null
  await tx
    .update(purchaseOrder)
    .set({ inboundShipmentId: shipmentId, updatedAt: new Date() })
    .where(eq(purchaseOrder.id, purchaseOrderId))
  await recost(tx, storeId, await lockCostingGroup(tx, storeId, { inboundShipmentId: shipmentId }))
  if (previous?.shipmentId) {
    await recost(
      tx,
      storeId,
      await lockCostingGroup(tx, storeId, { inboundShipmentId: previous.shipmentId }),
    )
  }
}

/** Take a purchase order off its shipment; it keeps only its own charges from now on. */
export async function detachPurchaseOrder(
  tx: StoreTx,
  storeId: string,
  purchaseOrderId: string,
): Promise<void> {
  const po = await findOrder(tx, storeId, purchaseOrderId)
  if (!po.shipmentId) return
  await lockCostingGroup(tx, storeId, { inboundShipmentId: po.shipmentId })
  await tx
    .update(purchaseOrder)
    .set({ inboundShipmentId: null, updatedAt: new Date() })
    .where(eq(purchaseOrder.id, purchaseOrderId))
  await recost(
    tx,
    storeId,
    await lockCostingGroup(tx, storeId, { inboundShipmentId: po.shipmentId }),
  )
  await recost(tx, storeId, await lockCostingGroup(tx, storeId, { purchaseOrderId }))
}

/** Only an empty shipment can go; its own charges go with it. */
export async function deleteInboundShipment(
  tx: StoreTx,
  storeId: string,
  id: string,
): Promise<void> {
  const group = await lockCostingGroup(tx, storeId, { inboundShipmentId: id })
  const [any] = await tx
    .select({ id: purchaseOrder.id })
    .from(purchaseOrder)
    .where(eq(purchaseOrder.inboundShipmentId, id))
    .limit(1)
  if (any || group.orderIds.length > 0) {
    throw new InventoryError(
      'SHIPMENT_NOT_EMPTY',
      'Remove its purchase orders before deleting this shipment',
      { storeId },
    )
  }
  await tx.delete(inboundShipment).where(eq(inboundShipment.id, id))
}

/** What is still to come in on a shipment, per purchase order (#1065). */
export type ShipmentOutstanding = {
  orders: {
    id: string
    number: number
    units: number
    lines: { lineId: string; outstanding: number }[]
  }[]
  units: number
  /** Purchase orders on the shipment still in draft: they must be ordered before it can arrive. */
  drafts: { id: string; number: number }[]
  /** Live (not cancelled) purchase orders on the shipment, of any status. */
  liveOrders: number
}

/** Units still outstanding on each receivable purchase order of the shipment. */
export async function shipmentOutstanding(
  tx: StoreTx,
  storeId: string,
  shipmentId: string,
): Promise<ShipmentOutstanding> {
  const pos = await tx
    .select({ id: purchaseOrder.id, number: purchaseOrder.number })
    .from(purchaseOrder)
    .where(
      and(
        eq(purchaseOrder.storeId, storeId),
        eq(purchaseOrder.inboundShipmentId, shipmentId),
        inArray(purchaseOrder.status, ['ordered', 'partially_received']),
      ),
    )
    .orderBy(purchaseOrder.number)
  const others = await tx
    .select({ id: purchaseOrder.id, number: purchaseOrder.number, status: purchaseOrder.status })
    .from(purchaseOrder)
    .where(
      and(
        eq(purchaseOrder.storeId, storeId),
        eq(purchaseOrder.inboundShipmentId, shipmentId),
        ne(purchaseOrder.status, 'cancelled'),
      ),
    )
    .orderBy(purchaseOrder.number)
  const drafts = others
    .filter((o) => o.status === 'draft')
    .map((o) => ({ id: o.id, number: o.number }))
  const orders: ShipmentOutstanding['orders'] = []
  for (const p of pos) {
    const { lines } = await loadPurchaseOrder(tx, storeId, p.id)
    const open = lines
      .map((l) => ({ lineId: l.id, outstanding: remainingOf(l) }))
      .filter((l) => l.outstanding > 0)
    if (open.length === 0) continue
    orders.push({
      id: p.id,
      number: p.number,
      units: open.reduce((n, l) => n + l.outstanding, 0),
      lines: open,
    })
  }
  return {
    orders,
    units: orders.reduce((n, o) => n + o.units, 0),
    drafts,
    liveOrders: others.length,
  }
}

/** "#PO1, #PO2" for an error message. */
const poNumbers = (orders: { number: number }[]) => orders.map((o) => `#PO${o.number}`).join(', ')

/**
 * "Mark as delivered" (#1065): receives every outstanding unit of every purchase order on the
 * shipment as accepted, at each order's own location, then marks the shipment delivered. Orders
 * with a short or damaged delivery are received on the order itself first (accepted and
 * rejected per line); whatever is left is what this takes in. Returns what it received, and how
 * much of it went to orders already waiting for stock (`promised`).
 *
 * Refused while any purchase order on it is still a draft (a draft can't be received, so the
 * shipment could never arrive), and when it carries no purchase orders at all.
 */
export async function receiveInboundShipment(
  tx: StoreTx,
  storeId: string,
  shipmentId: string,
  receivedBy: string | null = null,
): Promise<{ orders: number; units: number; promised: number }> {
  const [found] = await tx
    .select({ number: inboundShipment.number })
    .from(inboundShipment)
    .where(and(eq(inboundShipment.id, shipmentId), eq(inboundShipment.storeId, storeId)))
  if (!found)
    throw new InventoryError('SHIPMENT_NOT_FOUND', 'Inbound shipment not found', { storeId })
  const { orders, drafts, liveOrders } = await shipmentOutstanding(tx, storeId, shipmentId)
  if (drafts.length > 0) {
    throw new InventoryError(
      'SHIPMENT_HAS_DRAFTS',
      `${poNumbers(drafts)} ${drafts.length === 1 ? 'is' : 'are'} still a draft. Mark ${drafts.length === 1 ? 'it' : 'them'} as ordered first, then mark the shipment delivered.`,
      { storeId },
    )
  }
  if (liveOrders === 0) {
    throw new InventoryError(
      'SHIPMENT_NO_ORDERS',
      'Add the purchase orders this shipment carries before marking it delivered',
      { storeId },
    )
  }
  let units = 0
  let promised = 0
  for (const o of orders) {
    const result = await receivePurchaseOrder(
      tx,
      storeId,
      {
        id: o.id,
        receipts: o.lines.map((l) => ({ lineId: l.lineId, accepted: l.outstanding, rejected: 0 })),
        note: `Inbound shipment #IS${found.number} marked delivered`,
      },
      receivedBy,
    )
    units += result.units
    promised += result.promised
  }
  // Also covers a shipment whose orders were all received already, or that has none left open.
  await syncShipmentArrival(tx, storeId, shipmentId)
  return { orders: orders.length, units, promised }
}

/** The stages a shipment can be moved to by hand; "delivered" goes through receiving instead. */
export type ShipmentStage = Exclude<InboundShipmentInput['status'], 'delivered'>

/**
 * Move a shipment to another stage on its way (#1045, #1055: bulk "Change status"), keeping every
 * other field. A delivered shipment stays delivered: its stock is already in, so it can't go back
 * on the water.
 */
export async function setInboundShipmentStatus(
  tx: StoreTx,
  storeId: string,
  shipmentId: string,
  status: ShipmentStage,
): Promise<void> {
  const [found] = await tx
    .select({ status: inboundShipment.status })
    .from(inboundShipment)
    .where(and(eq(inboundShipment.id, shipmentId), eq(inboundShipment.storeId, storeId)))
  if (!found)
    throw new InventoryError('SHIPMENT_NOT_FOUND', 'Inbound shipment not found', { storeId })
  if (found.status === 'delivered')
    throw new InventoryError('SHIPMENT_DELIVERED', 'This shipment has already arrived', { storeId })
  await tx
    .update(inboundShipment)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(inboundShipment.id, shipmentId), eq(inboundShipment.storeId, storeId)))
}
