/**
 * RapidShyp's Get Order Info API (`GET /rapidshyp/apis/v1/get_orders_info?order_id=&channel_order_id=`,
 * docs: Forward B2C > Orders > Get Order Info). Unlike Track Order, which says "not found" until a
 * shipment has an AWB, it shows an order as it is: its status and its shipment lines (shipment id,
 * AWB once assigned, courier). `bookExisting` (`./existing`) asks it first for an order an earlier
 * booking left on RapidShyp (order 2529, 1 Dec 2026: approved there with no AWB, and every rebook
 * dead-ended because Track Order could not see it and Approve Order said "already approved").
 *
 * Documented answer: `{ status, remark, seller_order_id, order_status, shipment_lines: [{ shipment_id,
 * awb, courier_code, courier_name, parent_courier_name, applied_weight, ... }] }`. Read tolerantly:
 * camelCase names, a `data` wrapper, and an empty or null AWB before one is assigned. The unit of
 * `applied_weight` is not documented: `./weight` reads it.
 */

import type { BookingCalls } from './booking'
import type { FoundShipment } from './track'

const GET_ORDERS_INFO = '/rapidshyp/apis/v1/get_orders_info'

type Field = string | number | null | undefined

type OrderInfoLine = {
  shipment_id?: Field
  shipmentId?: Field
  awb?: Field
  awb_number?: Field
  courier_name?: Field
  courierName?: Field
  parent_courier_name?: Field
  parentCourierName?: Field
  shipment_status?: Field
  shipmentStatus?: Field
  status?: Field
  applied_weight?: Field
  appliedWeight?: Field
}

type OrderInfoBody = {
  status?: Field
  remark?: Field
  remarks?: Field
  order_status?: Field
  orderStatus?: Field
  shipment_lines?: OrderInfoLine[] | null
  shipmentLines?: OrderInfoLine[] | null
  data?: OrderInfoBody | OrderInfoBody[] | null
}

/**
 * What Get Order Info showed: the order's shipment as `FoundShipment`, the order's status, and
 * the weight RapidShyp applied to the shipment, as it wrote it.
 */
export type OrderInfo = FoundShipment & {
  orderStatus?: string | undefined
  appliedWeight?: string | number | undefined
}

const text = (v: Field) => (v == null ? '' : String(v).trim())
const CANCELLED = /cancel/i

/** The order out of the answer, whether at the top or inside `data` (an object or a list). */
function orderBody(r: OrderInfoBody | null | undefined): OrderInfoBody {
  const inner = Array.isArray(r?.data) ? r?.data[0] : r?.data
  const hasLines = (o: OrderInfoBody | null | undefined) =>
    !!(o?.shipment_lines ?? o?.shipmentLines)
  return (!hasLines(r) && inner ? inner : r) ?? {}
}

/**
 * Read a Get Order Info answer: `shipmentId`'s line when one is asked for and there, else the
 * first shipment line not cancelled, else the first one.
 */
export function readOrderInfo(r: OrderInfoBody | null | undefined, shipmentId?: string): OrderInfo {
  const body = orderBody(r)
  const orderStatus = text(body.order_status ?? body.orderStatus) || undefined
  const lines = (body.shipment_lines ?? body.shipmentLines ?? []).filter((l) =>
    text(l?.shipment_id ?? l?.shipmentId),
  )
  const lineCancelled = (l: OrderInfoLine) =>
    CANCELLED.test(text(l.shipment_status ?? l.shipmentStatus ?? l.status))
  const asked = shipmentId
    ? lines.find((l) => text(l.shipment_id ?? l.shipmentId) === shipmentId)
    : undefined
  const hit = asked ?? lines.find((l) => !lineCancelled(l)) ?? lines[0]
  const orderCancelled = !!orderStatus && CANCELLED.test(orderStatus)
  if (!hit) {
    const said = `${text(body.status ?? r?.status)} "${text(body.remark ?? body.remarks ?? r?.remark ?? r?.remarks)}", order_status ${orderStatus ?? 'none'}, no shipment lines`
    return { id: undefined, said, orderStatus, ...(orderCancelled ? { cancelled: true } : {}) }
  }
  const awb = text(hit.awb ?? hit.awb_number)
  const courierName = text(
    hit.courier_name ?? hit.courierName ?? hit.parent_courier_name ?? hit.parentCourierName,
  )
  const appliedWeight = hit.applied_weight ?? hit.appliedWeight
  return {
    id: text(hit.shipment_id ?? hit.shipmentId),
    said: '',
    orderStatus,
    ...(awb ? { awb } : {}),
    ...(courierName ? { courierName } : {}),
    ...(appliedWeight != null ? { appliedWeight } : {}),
    ...(orderCancelled || lineCancelled(hit) ? { cancelled: true } : {}),
  }
}

/**
 * Ask Get Order Info for an order filed under `orderRef`. `channel_order_id` is the same id for
 * the DEFAULT channel (docs). A failed call is reported in `said`, never thrown, so the older
 * lookups (Track Order, Approve Order) are asked next.
 */
export async function lookUpOrderInfo(
  calls: BookingCalls,
  orderRef: string,
  shipmentId?: string,
): Promise<OrderInfo> {
  const query = new URLSearchParams({ order_id: orderRef, channel_order_id: orderRef })
  try {
    const answer = await calls.get<OrderInfoBody>(`${GET_ORDERS_INFO}?${query}`)
    return readOrderInfo(answer, shipmentId)
  } catch (error) {
    return {
      id: undefined,
      said: `failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}
