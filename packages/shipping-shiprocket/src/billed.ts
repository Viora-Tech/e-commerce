/**
 * What Shiprocket billed for booked shipments, with the weight it charged (core's billed charge
 * sweep, `ShippingProvider.billedCharges`, 2 Dec 2026), so a courier re-weigh reaches profit and
 * Weight disputes.
 *
 *   GET /shipments/{shipment_id}  -> data.order_id
 *   GET /orders/show/{order_id}   -> data.awb_data { applied_weight, charged_weight,
 *                                    charges { zone, cod_charges, freight_charges,
 *                                    applied_weight_amount, charged_weight, charged_weight_amount,
 *                                    applied_weight_amount_rto, charged_weight_amount_rto } }
 *
 * Every field name is in Shiprocket's official API collection ("Get Specific Order Details",
 * apidocs.shiprocket.in, read 2 Dec 2026), whose example leaves them all empty strings, so the
 * meaning is read from the names: weights in kg (`applied_weight` "0.5" in its other examples),
 * amounts in rupees. `charged_weight_amount` is taken as the freight at the charged weight (as
 * `applied_weight_amount` is the freight at the applied weight), not the excess alone; not yet
 * seen on a live account. Shiprocket's `GET /billing/discrepancy` lists disputes too, but its
 * example answer is an empty list, so its rows' fields are unknown and it is not read.
 */
import type { BilledCharge } from '@commerce/shipping'

type Charges = {
  zone?: string | null
  cod_charges?: number | string | null
  freight_charges?: number | string | null
  applied_weight_amount?: number | string | null
  charged_weight?: number | string | null
  charged_weight_amount?: number | string | null
  applied_weight_amount_rto?: number | string | null
  charged_weight_amount_rto?: number | string | null
}

type AwbData = {
  applied_weight?: number | string | null
  charged_weight?: number | string | null
  charges?: Charges | null
}

type OrderShow = { data?: { awb_data?: AwbData | null } | null }
type ShipmentShow = { data?: { order_id?: number | string | null } | null }

const rupees = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}
const kgToGrams = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null
}

/**
 * The bill in one `orders/show` answer: freight at the charged weight when Shiprocket has one,
 * else at the applied weight, plus COD and any RTO freight. Null while it has no freight.
 */
export function billedChargeOf(answer: OrderShow | undefined): BilledCharge | null {
  const awb = answer?.data?.awb_data
  const c = awb?.charges
  const applied = rupees(c?.freight_charges) || rupees(c?.applied_weight_amount)
  const freight = rupees(c?.charged_weight_amount) || applied
  if (freight <= 0) return null
  const rto = rupees(c?.charged_weight_amount_rto) || rupees(c?.applied_weight_amount_rto)
  const zone = typeof c?.zone === 'string' && c.zone.trim() ? c.zone.trim() : null
  return {
    freightPaise: freight + rupees(c?.cod_charges) + rto,
    initialPaise: applied > 0 ? applied + rupees(c?.cod_charges) : null,
    chargedWeightGrams: kgToGrams(c?.charged_weight) ?? kgToGrams(awb?.charged_weight),
    zone,
    at: null,
  }
}

/** One shipment's bill by its Shiprocket shipment id; null without an id or a price. */
async function billOne(
  get: <T>(path: string) => Promise<T>,
  shipmentId: string | null | undefined,
): Promise<BilledCharge | null> {
  const id = Number(shipmentId)
  if (!Number.isInteger(id) || id <= 0) return null
  const shown = await get<ShipmentShow>(`/shipments/${id}`)
  const orderId = Number(shown?.data?.order_id)
  if (!Number.isInteger(orderId) || orderId <= 0) return null
  return billedChargeOf(await get<OrderShow>(`/orders/show/${orderId}`))
}

/**
 * Bills for several shipments, keyed by waybill, asked one after another (two calls each). A
 * failed call throws, so the sweep logs it and asks again on its next day.
 */
export async function billedChargesOf(
  get: <T>(path: string) => Promise<T>,
  refs: readonly { waybill: string; providerRef?: string | null | undefined }[],
): Promise<Map<string, BilledCharge | null>> {
  const out = new Map<string, BilledCharge | null>()
  for (const ref of refs) out.set(ref.waybill, await billOne(get, ref.providerRef))
  return out
}
