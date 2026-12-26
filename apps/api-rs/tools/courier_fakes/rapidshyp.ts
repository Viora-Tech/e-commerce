/**
 * Fake RapidShyp (packages/shipping-rapidshyp): answers shaped as its types (`TrackOrderResponse`,
 * `ServiceabilityResponse`, `LabelResponse`, cancel / de-allocate / pickup / NDR / return answers)
 * and its tests' fixtures. What is asked about decides the answer, so TS and api-rs always get the
 * same one. Test store config (made up): apiKey `rs-fake-key`, storeName `DEFAULT`,
 * pickupAddressName `Fake Warehouse`, originPincode `131028`.
 *
 * Serviceability (`serviceabilty_check`), by `Delivery_pincode` (or `Pickup_pincode` for 999005):
 *   any other PIN    three couriers (edd 2, 4 and 6 days from today, DD-MM-YYYY); with `cod: true`
 *                    the cheapest (Delhivery Surface) is missing, so it does not collect cash
 *   999001  HTTP 500             999002  HTTP 401 (also makes Test connection fail)
 *   999003  HTTP 400 "Invalid pincode" (a known remark: explained in the merchant's words)
 *   999004  HTTP 400 with an unknown remark          999005  no courier (empty list)
 *   999006  the COD ask answers HTTP 500, the prepaid one three couriers
 *   999007  a non-JSON body                          999008  freight as strings, one "N/A"
 *
 * Track Order (`track_order`), by `awb` (shipment id `S-<awb>`):
 *   RS-TRANSIT-*    in transit, three scans out of order and one unreadable (default)
 *   RS-DELIVERED-*  delivered, expected date "01-12-2026"
 *   RS-RTO-*        RTO in progress (status code RTO-INT)
 *   RS-NOSCAN-*     no scans: one event from current_status_date
 *   RS-OLDNAMES-*   scans under the pre-28-Nov names (date / status_code / status_description)
 *   RS-NONE-* / RS-UNTRACKED-*   no record ({ success: false, records: [] })
 *   RS-GONE-*       a deallocated shipment with an empty AWB, then the live one
 *   RS-DOWN-*  HTTP 500     RS-AUTH-*  HTTP 401     RS-REFUSE-*  HTTP 400 with a reason
 * By `orderId` (`getLabel`'s second lookup): `ORD-NONE*` has no record; any other id answers one
 * live shipment `SO-<orderId>` whose AWB is `NEW-<orderId>`.
 *
 * Label PDF (`generate_label`, by the AWB inside `S-<awb>`; `SO-*` ids give a link):
 *   default         a labelURL on rapidshyp-labels.s3.ap-south-1.amazonaws.com (a real PDF)
 *   RS-NOLABEL-*    `{ status: true, labelData: [] }` every time (getLabel asks 3 times)
 *   RS-EMPTYURL-*   an item with `labelURL: ""` and a labelRemarks
 *   RS-INLINE-*     the PDF inline as base64 under `label`
 *   RS-LABEL404-*   the POST answers 404, the GET fallback (`?shipmentId=`) answers a link
 *   RS-NOTPDF-*     the link serves an XML error page        RS-LABEL500-*  the link answers 500
 *   RS-LABELDOWN-*  Label PDF itself answers HTTP 500
 *
 * Cancel Order (`cancel_order`, by `orderId`): RS-NOCANCEL-* 200 `{ status: false, remarks }`;
 *   RS-CANCEL400-* HTTP 400 "Unable to Process cancellation at courier end"; else cancelled.
 * De-allocate (`de_allocate_shipment`, by the AWB in `shipmentId`): RS-NODEALLOC-* refused;
 *   RS-FREE-* "AWB not assigned" (already free, cancel goes on); else de-allocated.
 *   (RS-UNTRACKED-* never gets here: Track Order finds no shipment.)
 * NDR (`ndr/action`, by `awb`): RS-NDRFAIL-* `{ status: "FAILED", remarks }`; else SUCCESS.
 * Schedule Pickup (`schedule_pickup`, by `awb`): RS-NOPICKUP-* FAILED; RS-MOVED-* SUCCESS with a
 *   new AWB `<awb>-NEW`; else SUCCESS with the same AWB.
 * Create Return (`create_return`, by `orderId` = the return reference): R-FAIL-* no shipment
 *   (`remark`); R-NOAWB-* created but Return Schedule Pickup assigns no AWB; else return AWB
 *   `RET-<reference>`. Return serviceability with Pickup_pincode 999005: no courier.
 *
 * Booking (`createShipment`). The scenario is picked by a word in the receiver's name
 * (`shippingAddress.firstName`, any case) and remembered per order id until `/__reset`; shipment
 * ids are `SH-<orderId>`:
 *   default    create_order answers its shipment id; wrapper books Delhivery Surface (6001) with
 *              AWB `RSW<orderId>`, a label link and the pickup scheduled; assign_awb answers AWB
 *              `RSB<orderId>` with the courier asked (8001 Amazon Shipping Surface when none)
 *   "taken"    the bare order id (no `-n` suffix) is refused "Order id already exists" (HTTP 400);
 *              Get Order Info shows it cancelled, so the booking goes under `<orderId>-1`
 *   "noid"     create_order answers `shipment: []`; Approve Order answers the shipment id
 *   "heavy"    Get Order Info shows an applied weight of 3000 g (Update Order does not help)
 *   "noawb"    assign_awb answers "AWB allocation failed for all shipments"; the wrapper answers
 *              its shipment with no AWB
 * Get Order Info (`get_orders_info?order_id=`): the order's shipment with the package weight sent
 * as its applied weight. Update Order (`order_update`): SUCCESS with the shipment id. Approve
 * Order (`approve_orders`): `{ status, remark }` (with the id for "noid").
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

const LABEL_HOST = 'rapidshyp-labels.s3.ap-south-1.amazonaws.com'
export const hosts = ['api.rapidshyp.com', LABEL_HOST]

const V1 = '/rapidshyp/apis/v1'

/** A tiny but real PDF (starts `%PDF`). */
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
const PDF_BASE64 = Buffer.from(PDF).toString('base64')

/** Today plus `days` in India's calendar, as RapidShyp writes it (DD-MM-YYYY). */
function eddIn(days: number): string {
  const d = new Date(Date.now() + 330 * 60_000 + days * 86_400_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`
}

function couriers(cod: boolean, strings = false) {
  const list = [
    { courier_code: '6001', courier_name: 'Delhivery Surface', parent_courier_name: 'Delhivery', total_freight: 61.5, edd: eddIn(4), epd: eddIn(1), min_weight: 0.5 },
    { courier_code: '8001', courier_name: 'Amazon Shipping Surface', parent_courier_name: '', total_freight: 74.47, edd: eddIn(6), epd: eddIn(1) },
    { courier_code: '3001', courier_name: 'Blue Dart Air', parent_courier_name: 'Blue Dart', total_freight: 141.63, edd: eddIn(2), epd: eddIn(1) },
  ]
  const out = cod ? list.slice(1) : list
  if (!strings) return out
  return out.map((c, i) => ({ ...c, total_freight: i === 0 ? 'N/A' : String(c.total_freight) }))
}

function body(req: FakeRequest): Record<string, unknown> {
  try {
    const parsed = JSON.parse(req.body || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function serviceability(b: Record<string, unknown>): FakeAnswer {
  const to = str(b.Delivery_pincode)
  const from = str(b.Pickup_pincode)
  if (to === '999001') return { status: 500, text: 'upstream down' }
  if (to === '999002') return { status: 401, json: { status: false, remark: 'Invalid token' } }
  if (to === '999003') return { status: 400, json: { status: false, remark: 'Invalid pincode' } }
  if (to === '999004') return { status: 400, json: { status: false, remark: 'Weight slab not configured for this account' } }
  if (to === '999005' || from === '999005') return { json: { status: true, remark: 'No courier available', serviceable_courier_list: [] } }
  if (to === '999006' && b.cod === true) return { status: 500, text: '' }
  if (to === '999007') return { text: '<html><body>Bad gateway</body></html>' }
  return { json: { status: true, remark: 'Success', serviceable_courier_list: couriers(b.cod === true, to === '999008') } }
}

const scan = (at: string, code: string, text: string, location = 'HR_SNP') => ({
  scan: text,
  scan_datetime: at,
  scan_location: location,
  rapidshyp_status_code: code,
})

function shipmentFor(awb: string) {
  const base = { shipment_id: `S-${awb}`, awb, courier_name: 'Blue Dart', awb_assigned_date: '20-12-2026 19:02:10' }
  if (awb.startsWith('RS-DELIVERED'))
    return [
      {
        ...base,
        shipment_status: 'DELIVERED',
        current_courier_edd: '01-12-2026',
        current_tracking_status_code: 'DEL',
        current_tracking_status_desc: 'Delivered',
        current_status_date: '24-12-2026 14:05:00',
        track_scans: [scan('22-12-2026 10:00:00', 'PUC', 'Shipment picked up'), scan('24-12-2026 14:05:00', 'DEL', 'Delivered', 'DEL_OKHLA')],
      },
    ]
  if (awb.startsWith('RS-RTO'))
    return [
      {
        ...base,
        shipment_status: 'RTO IN TRANSIT',
        current_tracking_status_code: 'RTO-INT',
        current_tracking_status_desc: 'RTO In Transit',
        track_scans: [scan('24-12-2026 09:00:00', 'RTO-INT', 'RTO In Transit')],
      },
    ]
  if (awb.startsWith('RS-NOSCAN'))
    return [
      {
        ...base,
        shipment_status: 'READY_TO_SHIP',
        current_tracking_status_code: null,
        current_tracking_status_desc: 'Ready to ship',
        current_status_date: '23-12-2026 11:30:00',
        current_courier_edd: '2026-12-29',
        track_scans: null,
      },
    ]
  if (awb.startsWith('RS-OLDNAMES'))
    return [
      {
        ...base,
        shipment_status: 'IN TRANSIT',
        track_scans: [{ date: '2026-12-23 08:00:00', status_code: 'INT', status_description: 'In transit', location: 'DEL_HUB' }],
      },
    ]
  if (awb.startsWith('RS-GONE'))
    return [
      { shipment_id: `S-OLD-${awb}`, awb: '', shipment_status: 'DEALLOCATED', current_tracking_status_desc: 'Courier de-allocated' },
      { ...base, shipment_status: 'READY_TO_SHIP', current_tracking_status_code: 'SCB', track_scans: [] },
    ]
  return [
    {
      ...base,
      shipment_status: 'IN TRANSIT',
      current_courier_edd: '28-12-2026',
      current_tracking_status_code: 'INT',
      current_tracking_status_desc: 'In Transit',
      current_status_date: '23-12-2026 09:18:04',
      track_scans: [
        scan('23-12-2026 09:18:04', 'INT', 'Shipment In Transit', 'DEL_HUB'),
        scan('21-12-2026 20:12:48', 'SCB', 'Order registered'),
        scan('22-12-2026 14:05:00', 'PUC', 'Shipment picked up'),
        { scan: 'Bad row', scan_datetime: '', rapidshyp_status_code: 'INT' },
      ],
    },
  ]
}

function trackOrder(b: Record<string, unknown>): FakeAnswer {
  const awb = str(b.awb)
  const orderId = str(b.orderId)
  if (!awb && orderId) {
    if (orderId.startsWith('ORD-NONE')) return { json: { success: false, msg: 'No record found', records: [] } }
    return {
      json: {
        success: true,
        msg: 'success',
        records: [
          {
            seller_order_id: orderId,
            shipment_details: [{ shipment_id: `SO-${orderId}`, awb: `NEW-${orderId}`, shipment_status: 'READY_TO_SHIP', current_tracking_status_code: 'SCB' }],
          },
        ],
      },
    }
  }
  if (awb.startsWith('RS-DOWN')) return { status: 500, text: 'upstream down' }
  if (awb.startsWith('RS-AUTH')) return { status: 401, json: { msg: 'Invalid token' } }
  if (awb.startsWith('RS-REFUSE')) return { status: 400, json: { success: false, msg: 'AWB format not recognised' } }
  if (awb.startsWith('RS-NONE') || awb.startsWith('RS-UNTRACKED')) return { json: { success: false, msg: 'Tracking data not found', records: [] } }
  return { json: { success: true, msg: 'success', records: [{ seller_order_id: 'FAKE', creation_date: '20-12-2026 18:56:14', shipment_details: shipmentFor(awb) }] } }
}

const labelUrl = (id: string, kind = 'labels') => `https://${LABEL_HOST}/${kind}/${encodeURIComponent(id)}.pdf`

function label(ids: string[], viaGet: boolean): FakeAnswer {
  const id = ids[0] ?? ''
  const awb = id.replace(/^S-/, '')
  if (awb.startsWith('RS-LABELDOWN')) return { status: 500, text: 'label service down' }
  if (awb.startsWith('RS-LABEL404') && !viaGet) return { status: 404, text: '' }
  if (awb.startsWith('RS-NOLABEL')) return { json: { status: true, remarks: 'Label not generated yet', labelData: [] } }
  if (awb.startsWith('RS-EMPTYURL'))
    return { json: { status: true, remarks: 'Success', labelData: [{ shipmentId: id, labelURL: '', labelRemarks: 'Label generation in progress' }] } }
  if (awb.startsWith('RS-INLINE')) return { json: { status: true, remarks: 'Success', labelData: [{ shipmentId: id, label: PDF_BASE64 }] } }
  if (awb.startsWith('RS-NOTPDF')) return { json: { status: true, labelData: [{ shipmentId: id, labelURL: labelUrl(id, 'notpdf') }] } }
  if (awb.startsWith('RS-LABEL500')) return { json: { status: true, labelData: [{ shipmentId: id, labelURL: labelUrl(id, 'down') }] } }
  return { json: { status: true, remarks: 'Label generated', labelData: [{ shipmentId: id, labelURL: labelUrl(id), labelRemarks: 'Success' }] } }
}

function labelFile(path: string): FakeAnswer {
  if (path.startsWith('/notpdf/')) return { headers: { 'content-type': 'application/xml' }, text: '<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>' }
  if (path.startsWith('/down/')) return { status: 500, text: 'S3 unavailable' }
  return { headers: { 'content-type': 'application/pdf' }, bytes: PDF }
}

/** Booking scenarios by order id (see above), and the package weight each order was sent with. */
const orders = new Map<string, { scenario: string; grams: number }>()

export function reset() {
  orders.clear()
}

const SCENARIOS = ['taken', 'noid', 'heavy', 'noawb']

function scenarioOf(b: Record<string, unknown>): string {
  const address = (b.shippingAddress ?? {}) as Record<string, unknown>
  const name = str(address.firstName).toLowerCase()
  return SCENARIOS.find((s) => name.includes(s)) ?? 'default'
}

const baseId = (orderId: string) => orderId.replace(/-\d+$/, '')
const orderOfShipment = (shipmentId: string) => shipmentId.replace(/^SH-/, '')

function packageGrams(b: Record<string, unknown>): number {
  const p = (b.packageDetails ?? {}) as Record<string, unknown>
  return typeof p.packageWeight === 'number' ? p.packageWeight : 500
}

/** create_order and wrapper: remember the order, refuse a "taken" bare id. */
function newOrder(b: Record<string, unknown>, wrapper: boolean): FakeAnswer {
  const orderId = str(b.orderId)
  const scenario = scenarioOf(b)
  orders.set(orderId, { scenario, grams: packageGrams(b) })
  if (scenario === 'taken' && baseId(orderId) === orderId) {
    return { status: 400, json: { status: 'FAILED', remarks: `Order id ${orderId} already exists` } }
  }
  const shipmentId = `SH-${orderId}`
  if (!wrapper) {
    if (scenario === 'noid') return { json: { status: 'SUCCESS', remarks: 'Order created', order_id: orderId, shipment: [] } }
    return { json: { status: 'SUCCESS', remarks: 'Order created', order_id: orderId, shipment: [{ shipment_id: shipmentId }] } }
  }
  const noAwb = scenario === 'noawb'
  return {
    json: {
      status: 'SUCCESS',
      remarks: noAwb ? 'Order created, AWB not generated' : 'Order created',
      orderId,
      orderCreated: true,
      shipment: [
        {
          shipmentId,
          awbGenerated: !noAwb,
          labelGenerated: !noAwb,
          pickupScheduled: !noAwb,
          awb: noAwb ? '' : `RSW${orderId}`,
          courierCode: noAwb ? '' : '6001',
          courierName: noAwb ? '' : 'Delhivery Surface',
          labelURL: noAwb ? '' : labelUrl(shipmentId),
          appliedWeight: noAwb ? null : packageGrams(b),
        },
      ],
    },
  }
}

const COURIER_NAMES: Record<string, string> = { '6001': 'Delhivery Surface', '8001': 'Amazon Shipping Surface', '3001': 'Blue Dart Air' }

function assignAwb(b: Record<string, unknown>): FakeAnswer {
  const shipmentId = str(b.shipment_id)
  const orderId = orderOfShipment(shipmentId)
  const order = orders.get(orderId)
  if (order?.scenario === 'noawb') return { json: { status: 'FAILED', remarks: 'AWB allocation failed for all shipments' } }
  const code = str(b.courier_code) || '8001'
  return {
    json: {
      status: 'SUCCESS',
      remarks: 'AWB assigned',
      shipment_id: shipmentId,
      order_id: orderId,
      awb: `RSB${orderId}`,
      courier_code: code,
      courier_name: COURIER_NAMES[code] ?? `Courier ${code}`,
      applied_weight: order?.grams ?? 500,
    },
  }
}

function orderInfo(query: string): FakeAnswer {
  const orderId = new URLSearchParams(query).get('order_id') ?? ''
  const order = orders.get(orderId)
  if (!order) return { json: { status: 'FAILED', remark: 'Order not found', shipment_lines: [] } }
  if (order.scenario === 'taken' && baseId(orderId) === orderId) {
    return {
      json: {
        status: 'SUCCESS',
        remark: 'Success',
        seller_order_id: orderId,
        order_status: 'CANCELLED',
        shipment_lines: [{ shipment_id: `SH-${orderId}`, awb: null, shipment_status: 'CANCELLED' }],
      },
    }
  }
  return {
    json: {
      status: 'SUCCESS',
      remark: 'Success',
      seller_order_id: orderId,
      order_status: 'APPROVED',
      shipment_lines: [{ shipment_id: `SH-${orderId}`, awb: '', shipment_status: 'APPROVED', applied_weight: order.scenario === 'heavy' ? 3000 : order.grams }],
    },
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  if (req.host === LABEL_HOST) return req.method === 'GET' ? labelFile(req.path) : { status: 405, text: '' }
  const b = body(req)
  const route = `${req.method} ${req.path}`
  if (route === `POST ${V1}/create_order`) return newOrder(b, false)
  if (route === `POST ${V1}/wrapper`) return newOrder(b, true)
  if (route === `POST ${V1}/assign_awb`) return assignAwb(b)
  if (route === `GET ${V1}/get_orders_info`) return orderInfo(req.query)
  if (route === `POST ${V1}/order_update`) {
    const orderId = str(b.orderId)
    const order = orders.get(orderId)
    if (order && order.scenario !== 'heavy') order.grams = packageGrams(b)
    return { json: { status: 'SUCCESS', remarks: 'Order updated', updated_shipment_details: [{ shipment_id: `SH-${orderId}` }] } }
  }
  if (route === `POST ${V1}/approve_orders`) {
    const ids = Array.isArray(b.order_id) ? b.order_id.map(String) : []
    const orderId = ids[0] ?? ''
    if (orders.get(orderId)?.scenario === 'noid') return { json: { status: 'SUCCESS', remark: 'Order approved', data: [{ order_id: orderId, shipment_id: `SH-${orderId}` }] } }
    return { json: { status: 'SUCCESS', remark: 'Order approved' } }
  }
  if (route === `POST ${V1}/serviceabilty_check`) return serviceability(b)
  if (route === `POST ${V1}/track_order`) return trackOrder(b)
  if (route === `POST ${V1}/generate_label`) return label(Array.isArray(b.shipmentId) ? b.shipmentId.map(String) : [], false)
  if (route === `GET ${V1}/generate_label`) return label(new URLSearchParams(req.query).getAll('shipmentId'), true)
  if (route === `POST ${V1}/cancel_order`) {
    const id = str(b.orderId)
    if (id.startsWith('RS-NOCANCEL')) return { json: { status: false, remarks: 'Order already shipped, cannot cancel' } }
    if (id.startsWith('RS-CANCEL400')) return { status: 400, json: { status: false, remarks: 'Unable to Process cancellation at courier end . Please try again after some time' } }
    return { json: { status: true, remarks: 'Order cancelled successfully' } }
  }
  if (route === `POST ${V1}/de_allocate_shipment`) {
    const awb = str(b.shipmentId).replace(/^S-/, '')
    if (awb.startsWith('RS-NODEALLOC')) return { json: { status: false, remarks: 'Shipment cannot be de-allocated after pickup' } }
    if (awb.startsWith('RS-FREE')) return { json: { status: false, remarks: 'AWB not assigned' } }
    return { json: { status: true, remarks: 'Shipment successfully de-allocated.' } }
  }
  if (route === `POST ${V1}/ndr/action`) {
    if (str(b.awb).startsWith('RS-NDRFAIL')) return { json: { status: 'FAILED', remarks: 'NDR action not allowed for this AWB' } }
    return { json: { status: 'SUCCESS', remarks: 'NDR action submitted' } }
  }
  if (route === `POST ${V1}/schedule_pickup`) {
    const awb = str(b.awb)
    if (awb.startsWith('RS-NOPICKUP')) return { json: { status: 'FAILED', remarks: ' Pickup already scheduled ' } }
    const out = awb.startsWith('RS-MOVED') ? `${awb}-NEW` : awb
    return { json: { status: 'SUCCESS', remarks: 'Pickup scheduled', shipmentId: str(b.shipment_id), orderId: 'FAKE', awb: out, courierCode: '3001', courierName: 'Blue Dart Air' } }
  }
  if (route === `POST ${V1}/create_return`) {
    const ref = str(b.orderId)
    if (ref.startsWith('R-FAIL')) return { json: { status: 'FAILED', remark: 'Invalid pickup pincode', order_id: '', shipment: [] } }
    return { json: { status: 'SUCCESS', remark: 'Return order created', order_id: ref, shipment: [{ shipment_id: `RS-RET-${ref}` }] } }
  }
  if (route === `POST ${V1}/return_schedule_pickup`) {
    const id = str(b.shipment_id)
    if (id.startsWith('RS-RET-R-NOAWB')) return { json: { status: 'FAILED', remarks: 'No courier available for reverse pickup' } }
    return { json: { status: 'SUCCESS', remarks: 'Pickup scheduled', shipmentId: id, orderId: id, awb: `RET-${id.replace(/^RS-RET-/, '')}`, courierCode: str(b.courier_code) } }
  }
  return { status: 404, json: { message: `fake rapidshyp: no route ${route}` } }
}
