/** SOURCE OF TRUTH: invoiceParcels, parcelSource
 * WHAT:  The parcels (fulfilment orders) an order's tax invoices bill, and what one parcel's
 *        invoice prints: its goods, its share of the order's money and GST, and its GSTIN.
 * WHY:   An order shipped from two warehouses is two supplies from two GSTINs, so it gets one
 *        tax invoice per parcel, each numbered in its own GSTIN's series. Checkout stored each
 *        parcel's share and tax (@commerce/core tax/parcel-gst.ts); an invoice prints exactly
 *        that, so the two invoices add up to what the shopper paid. A parcel without stored
 *        figures (a converted draft) takes the order's discount, fee and shipping by goods
 *        value, and the tax is worked out from its lines and GSTIN.
 * WHERE: queue.ts makes one draft per parcel; issue.ts `orderSnapshot` builds a parcel's
 *        document. Order-level documents (confirmation, packing slip, vouchers) stay per order.
 */
import { ensureFulfillmentOrders } from '@commerce/core/fulfillment-orders'
import { type ParcelMoney, parcelMoney } from '@commerce/core/settlement'
import { fulfillmentOrder, gstRegistration, type StoreTx } from '@commerce/db'
import { and, asc, eq, ne } from 'drizzle-orm'

export type InvoiceParcel = typeof fulfillmentOrder.$inferSelect

/**
 * The parcels an order's tax invoices bill, in parcel order. Parcels are made first for an
 * order that predates them; a cancelled parcel sent nothing and is never invoiced.
 */
export async function invoiceParcels(
  tx: StoreTx,
  storeId: string,
  orderId: string,
): Promise<InvoiceParcel[]> {
  await ensureFulfillmentOrders({ tx, storeId }, orderId)
  return tx
    .select()
    .from(fulfillmentOrder)
    .where(and(eq(fulfillmentOrder.orderId, orderId), ne(fulfillmentOrder.status, 'cancelled')))
    .orderBy(asc(fulfillmentOrder.position))
}

/** One parcel's invoice inputs. */
export type ParcelSource = ParcelMoney & {
  parcel: InvoiceParcel
  /** Billed under a composition-scheme GSTIN: a bill of supply, no GST. */
  composition: boolean
}

export async function parcelSource(
  tx: StoreTx,
  storeId: string,
  orderId: string,
  parcelId: string,
): Promise<ParcelSource> {
  const parcels = await invoiceParcels(tx, storeId, orderId)
  const parcel = parcels.find((p) => p.id === parcelId)
  if (!parcel) throw new Error(`parcel ${parcelId} is not a live parcel of order ${orderId}`)
  const money = await parcelMoney(tx, orderId, parcelId)
  if (!money) throw new Error(`order ${orderId} not found`)
  const [registration] = parcel.gstRegistrationId
    ? await tx
        .select({ type: gstRegistration.registrationType })
        .from(gstRegistration)
        .where(eq(gstRegistration.id, parcel.gstRegistrationId))
    : []
  return { ...money, parcel, composition: registration?.type === 'composition' }
}
