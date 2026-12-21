/** SOURCE OF TRUTH: receiving a purchase order at landed cost — WHAT: checks in accepted and
 * rejected units per line, moves accepted units from incoming to on hand, books them into
 * the variant's weighted average cost at the line's landed unit cost, and records the
 * receipt with the cost before and after. WHY: the moment stock lands is the moment its
 * true cost (goods plus freight, duty and clearing, without recoverable GST) has to reach
 * the product, so margins are right from the first sale.
 */
import {
  inventoryLevel,
  newId,
  purchaseOrder,
  purchaseOrderLine,
  purchaseOrderReceipt,
  purchaseOrderReceiptLine,
  type StoreTx,
  variant,
} from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import { fillMissingSaleCost } from '../order/sale-cost-backfill'
import { assertReceiptSerials, type RefusedSerial, serialsForReceipt } from '../serials/add'
import { lockCostingGroup, onHandEverywhere, recost } from './costing'
import { weightedAverageCost } from './landed-cost'
import { adjustIncoming, adjustStock, InventoryError } from './levels'
import { loadPurchaseOrder } from './purchase-orders'
import type { Receipt } from './schemas'
import { syncShipmentArrival } from './shipment-arrival'
import { availableOf, clampReceipt, purchaseOrderStatus } from './stock'

export type ReceivedLine = {
  lineId: string
  variantId: string
  accepted: number
  rejected: number
  landedUnitPaise: number
  /** The variant's cost before and after; null when nothing was accepted on the line. */
  costBeforePaise: number | null
  costAfterPaise: number | null
}

export type ReceiptResult = {
  /** Units accepted onto stock in this call. */
  units: number
  rejected: number
  /**
   * Accepted units that went to orders already waiting for them (pre-orders); the rest of
   * `units` is free to sell. Only what the receiving location's own orders hold counts.
   */
  promised: number
  /** Null when the call received nothing (every count was zero or already in). */
  receiptId: string | null
  lines: ReceivedLine[]
  /** Serial numbers put on record, and the ones left out with why (the units still count). */
  serials: { added: number; refused: (RefusedSerial & { lineId: string })[] }
}

/** Units free to sell at one location, never below zero; null when stock is not counted. */
async function freeToSell(tx: StoreTx, variantId: string, locationId: string) {
  const [row] = await tx
    .select({
      tracked: variant.trackInventory,
      onHand: inventoryLevel.onHand,
      reserved: inventoryLevel.reserved,
    })
    .from(variant)
    .leftJoin(
      inventoryLevel,
      and(eq(inventoryLevel.variantId, variant.id), eq(inventoryLevel.locationId, locationId)),
    )
    .where(eq(variant.id, variantId))
  if (!row?.tracked) return null
  return Math.max(0, availableOf({ onHand: row.onHand ?? 0, reserved: row.reserved ?? 0 }))
}

/** Book `accepted` units into the variant's average cost; returns the cost before and after. */
async function bookCost(tx: StoreTx, variantId: string, accepted: number, landedUnitPaise: number) {
  const [v] = await tx
    .select({ cost: variant.costPaise })
    .from(variant)
    .where(eq(variant.id, variantId))
    .for('update')
  const before = v?.cost ?? null
  const after = weightedAverageCost({
    onHandBefore: await onHandEverywhere(tx, variantId),
    costBefore: before,
    receivedQty: accepted,
    landedUnitPaise,
  })
  if (after !== before) {
    await tx.update(variant).set({ costPaise: after }).where(eq(variant.id, variantId))
  }
  return { before, after }
}

/**
 * Receive some or all of what is outstanding. Accepted units leave incoming and land on hand
 * at the destination (logged as `received`) at the line's landed cost; rejected units only
 * leave incoming. The order is recosted first, so the latest charges are in the cost.
 */
export async function receivePurchaseOrder(
  tx: StoreTx,
  storeId: string,
  receipt: Receipt,
  receivedBy: string | null = null,
  /** Who scanned the serials, for the life of each unit. */
  scannedBy: string | null = null,
): Promise<ReceiptResult> {
  const group = await lockCostingGroup(tx, storeId, { purchaseOrderId: receipt.id })
  const { po, lines } = await loadPurchaseOrder(tx, storeId, receipt.id)
  if (po.status !== 'ordered' && po.status !== 'partially_received') {
    throw new InventoryError('PO_NOT_RECEIVABLE', 'Nothing is outstanding on this order', {
      storeId,
    })
  }
  const costs = await recost(tx, storeId, group)
  const landed = new Map(costs.lines.map((l) => [l.lineId, l.landedUnitPaise]))
  const byId = new Map(lines.map((l) => [l.id, l]))
  const done: ReceivedLine[] = []
  let promised = 0
  const scans = receipt.receipts.flatMap((r) => {
    const line = byId.get(r.lineId)
    return line && r.serials ? [{ ...r, serials: r.serials, variantId: line.variantId }] : []
  })
  await assertReceiptSerials({ tx, storeId }, scans)

  for (const r of receipt.receipts) {
    const line = byId.get(r.lineId)
    if (!line) continue
    const accepted = clampReceipt(line, r.accepted)
    const rejected = clampReceipt({ ...line, received: line.received + accepted }, r.rejected)
    if (accepted + rejected === 0) continue
    const unit = landed.get(line.id) ?? line.unitCostPaise
    let cost: { before: number | null; after: number | null } = { before: null, after: null }
    await adjustIncoming(tx, storeId, line.variantId, po.locationId, -(accepted + rejected))
    if (accepted > 0) {
      cost = await bookCost(tx, line.variantId, accepted, unit)
      // A first cost reaches the orders that sold this variant with none (sale-cost-backfill.ts).
      if (cost.before === null && cost.after !== null) {
        await fillMissingSaleCost(tx, storeId, [line.variantId], po.id)
      }
      const freeBefore = await freeToSell(tx, line.variantId, po.locationId)
      await adjustStock(tx, {
        storeId,
        variantId: line.variantId,
        locationId: po.locationId,
        delta: accepted,
        reason: 'received',
        note: `Purchase order #${po.number}`,
      })
      const freeAfter = await freeToSell(tx, line.variantId, po.locationId)
      // What did not become free to sell was already promised to orders.
      if (freeBefore !== null && freeAfter !== null) {
        promised += Math.max(0, accepted - (freeAfter - freeBefore))
      }
    }
    const next = {
      received: line.received + accepted,
      rejected: line.rejected + rejected,
      costedUnits: line.costedUnits + accepted,
      bookedCostPaise: line.bookedCostPaise + accepted * unit,
    }
    await tx.update(purchaseOrderLine).set(next).where(eq(purchaseOrderLine.id, line.id))
    byId.set(line.id, { ...line, ...next })
    done.push({
      lineId: line.id,
      variantId: line.variantId,
      accepted,
      rejected,
      landedUnitPaise: unit,
      costBeforePaise: cost.before,
      costAfterPaise: cost.after,
    })
  }

  if (done.length === 0)
    return {
      units: 0,
      rejected: 0,
      promised: 0,
      receiptId: null,
      lines: [],
      serials: { added: 0, refused: [] },
    }

  const receiptId = newId()
  await tx.insert(purchaseOrderReceipt).values({
    id: receiptId,
    storeId,
    purchaseOrderId: po.id,
    locationId: po.locationId,
    receivedBy,
    note: receipt.note || null,
  })
  await tx.insert(purchaseOrderReceiptLine).values(
    done.map((d) => ({
      id: newId(),
      storeId,
      receiptId,
      purchaseOrderLineId: d.lineId,
      accepted: d.accepted,
      rejected: d.rejected,
      landedUnitCostPaise: d.landedUnitPaise,
      costBeforePaise: d.costBeforePaise,
      costAfterPaise: d.costAfterPaise,
    })),
  )
  const serials = await serialsForReceipt(
    { tx, storeId },
    {
      purchaseOrderId: po.id,
      receiptId,
      locationId: po.locationId,
      author: scannedBy,
      lines: scans.map((s) => ({
        ...s,
        accepted: done.find((d) => d.lineId === s.lineId)?.accepted ?? 0,
      })),
    },
  )
  const status = purchaseOrderStatus([...byId.values()], po.status)
  await tx
    .update(purchaseOrder)
    .set({ status, updatedAt: new Date() })
    .where(eq(purchaseOrder.id, po.id))
  // The last order on a shipment to come in marks the shipment delivered (#1062).
  if (po.inboundShipmentId) await syncShipmentArrival(tx, storeId, po.inboundShipmentId)
  return {
    units: done.reduce((n, d) => n + d.accepted, 0),
    rejected: done.reduce((n, d) => n + d.rejected, 0),
    promised,
    receiptId,
    lines: done,
    serials,
  }
}
