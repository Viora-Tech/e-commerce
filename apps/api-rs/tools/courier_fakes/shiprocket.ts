/**
 * Fake Shiprocket (packages/shipping-shiprocket): answers shaped as its types
 * (`LoginResponse`, `ServiceabilityResponse`, `CreateOrderResponse`, `AssignAwbResponse`,
 * `LabelResponse`, `TrackResponse`, `./cancel`, `./pickup`, `./booked`) and its tests describe.
 * Everything lives under /v1/external. What was sent decides the answer, so TS and api-rs always
 * get the same one.
 *
 * Login (POST /auth/login), by the email's start:
 *   sr-badlogin*    HTTP 401;  sr-loginrefuse* HTTP 400 { message };  sr-logindown* HTTP 500
 *   sr-notoken*     200 with no token ({ message: 'Account suspended' }) -> auth error
 *   anything else   { token: 'fake-sr-token' }
 *
 * Serviceability (GET /courier/serviceability/), by delivery_postcode:
 *   999999  no couriers            200200  odd shapes (string numbers, no rate, itemised charges)
 *   500500  HTTP 500               401401  HTTP 401
 *   400400  HTTP 422 with a reason anything else: two couriers (ids 10 and 20)
 *
 * Orders (POST /orders/create/adhoc and /orders/create/return), by the ship-to name
 * (billing_customer_name, or pickup_customer_name for a return):
 *   SR-REFUSE*   200 with no shipment_id ({ status_code: 422, message })
 *   SR-DUP*      HTTP 400 { message: 'Order Id already exists' }
 *   SR-DOWN*     HTTP 500
 *   SR-NOAWB*    shipment 71xxxx: assign gives no AWB
 *   SR-NOLABEL*  shipment 72xxxx: label HTTP 500 (booking still stands)
 *   SR-NOPICKUP* shipment 73xxxx: pickup refused at booking ({ pickup_status: 0 })
 *   SR-NESTED*   shipment 74xxxx: label under response.label_url, courier_company_id as text
 *   SR-NOCHARGE* shipment 75xxxx: /orders/show has no charges yet
 *   anything else shipment 80xxxx
 * The Shiprocket order id is always shipment id + 1000000, so /orders/show/{id} and
 * /orders/cancel know the scenario too. Shipment ids come from the order_id sent (digits).
 *
 * Track (GET /courier/track/awb/{awb}), by the AWB's start:
 *   SR-DELIVERED*  delivered;  SR-RTO* RTO initiated;  SR-LOST* lost;  SR-OFD* out for delivery
 *   SR-ZONED*      scan times that name their zone;  SR-BADDATE* an unreadable scan date
 *   SR-KEYORDER*   two entries, one under a number key (JS lists it first)
 *   SR-NONE*       {} (no record);  SR-NULLDATA* { awb: { tracking_data: null } }
 *   SR-DOWN* HTTP 500;  SR-AUTH* HTTP 401;  SR-REFUSE* HTTP 400 with a reason
 *   anything else  in transit, two scans (India time, no zone)
 *
 * Cancel by AWB (POST /orders/cancel/shipment/awbs), by awbs[0]:
 *   SR-NOCANCEL*  200 { status_code: 400, message }      SR-CANCEL400* HTTP 400 { message }
 *   SR-CANCELERR* 200 { errors: { awb: [..] } }, no message
 *   SR-CANCELSTR* 200 { errors: 'Shipment in transit' }  SR-CANCEL404* HTTP 404, empty body
 *   SR-CANCELDOWN* HTTP 500                               anything else accepted
 * Cancel a pushed order (POST /orders/cancel): ids[0] 666 -> HTTP 400 { message }; else accepted.
 *
 * Pickup (POST /courier/generate/pickup), by the first shipment id: 73xxxx refused with a
 * message, 76xxxx refused with response.data only, 77xxxx taken with no token number,
 * anything else taken with a token number.
 *
 * NDR (POST /ndr/reattempt), by awb: SR-NDRFAIL* { error };  SR-NDRDOWN* HTTP 500; else accepted.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['apiv2.shiprocket.in']

const PREFIX = '/v1/external'

const body = (req: FakeRequest) => {
  try {
    return (JSON.parse(req.body || '{}') ?? {}) as Record<string, unknown>
  } catch {
    return {}
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** A shipment id for an order: the scenario's base plus the order id's digits (kept short). */
function shipmentIdFor(name: string, orderId: string): number {
  const n = Number((orderId.replace(/\D/g, '') || '1').slice(-4))
  const base = name.startsWith('SR-NOAWB')
    ? 710000
    : name.startsWith('SR-NOLABEL')
      ? 720000
      : name.startsWith('SR-NOPICKUP')
        ? 730000
        : name.startsWith('SR-NESTED')
          ? 740000
          : name.startsWith('SR-NOCHARGE')
            ? 750000
            : 800000
  return base + n
}

const scenario = (shipmentId: unknown) => Math.floor(Number(shipmentId) / 10000)

function createOrder(name: string, orderId: string): FakeAnswer {
  if (name.startsWith('SR-REFUSE')) return { json: { status_code: 422, message: 'Wrong Pickup location entered.' } }
  if (name.startsWith('SR-DUP')) return { status: 400, json: { message: 'Order Id already exists', status_code: 400 } }
  if (name.startsWith('SR-DOWN')) return { status: 500, text: 'upstream down' }
  const shipment = shipmentIdFor(name, orderId)
  return { json: { order_id: shipment + 1_000_000, shipment_id: shipment, status: 'NEW', status_code: 1, onboarding_completed_now: 0 } }
}

function serviceability(req: FakeRequest): FakeAnswer {
  const q = new URLSearchParams(req.query)
  const to = q.get('delivery_postcode') ?? ''
  if (to === '500500') return { status: 500, text: 'upstream down' }
  if (to === '401401') return { status: 401, json: { message: 'Token has expired' } }
  if (to === '400400') return { status: 422, json: { message: 'Delivery postcode not serviceable', status_code: 422 } }
  if (to === '999999') return { json: { status: 200, data: { available_courier_companies: [] } } }
  if (to === '200200')
    return {
      json: {
        status: 200,
        data: {
          available_courier_companies: [
            { courier_company_id: '31', courier_name: 'Xpressbees Surface', cod: '1', freight_charge: '74.5', cod_charges: '30', coverage_charges: 0, other_charges: '1.25', charge_weight: '0.5', estimated_delivery_days: '4' },
            { courier_company_id: 32, cod: 0, rate: 'n/a', estimated_delivery_days: '' },
            { courier_name: 'No id courier', rate: 55, estimated_delivery_days: 2 },
          ],
        },
      },
    }
  return {
    json: {
      status: 200,
      data: {
        available_courier_companies: [
          { courier_company_id: 10, courier_name: 'Delhivery Surface', cod: 1, rate: 89.6, freight_charge: 59.6, cod_charges: 30, charge_weight: 0.5, estimated_delivery_days: '5', etd: 'Dec 30, 2026', is_surface: true },
          { courier_company_id: 20, courier_name: 'Bluedart Air', cod: 0, rate: 142, freight_charge: 142, charge_weight: 1, estimated_delivery_days: '2', etd: 'Dec 27, 2026', is_surface: false },
        ],
      },
    },
  }
}

const act = (date: string, status: string, activity: string, location = 'Sonipat Hub') => ({ date, status, activity, location })

function trackingFor(awb: string): FakeAnswer {
  if (awb.startsWith('SR-DOWN')) return { status: 500, text: 'upstream down' }
  if (awb.startsWith('SR-AUTH')) return { status: 401, json: { message: 'Unauthenticated.' } }
  if (awb.startsWith('SR-REFUSE')) return { status: 400, json: { message: 'Invalid AWB number', status_code: 400 } }
  if (awb.startsWith('SR-NONE')) return { json: {} }
  if (awb.startsWith('SR-NULLDATA')) return { json: { [awb]: { tracking_data: null } } }
  const data = (current: string, activities: unknown[], extra: Record<string, unknown> = {}) => ({
    tracking_data: { track_status: 1, shipment_status: 6, current_status: current, shipment_track_activities: activities, track_url: `https://shiprocket.co/tracking/${awb}`, etd: '2026-12-28 23:59:59', ...extra },
  })
  if (awb.startsWith('SR-DELIVERED'))
    return { json: { [awb]: data('Delivered', [act('2026-12-24 14:05:00', 'Delivered', 'Delivered to consignee', 'Delhi'), act('2026-12-22 10:00:00', 'Pickup Generated', 'Pickup scheduled')]) } }
  if (awb.startsWith('SR-RTO')) return { json: { [awb]: data('RTO Initiated', [act('2026-12-24 09:00:00', 'RTO Initiated', 'Return to origin started')]) } }
  if (awb.startsWith('SR-LOST')) return { json: { [awb]: data('Lost', [act('2026-12-24 09:00:00', 'Lost', '')], { etd: null }) } }
  if (awb.startsWith('SR-OFD')) return { json: { [awb]: data('Out For Delivery', [act('24-12-2026 08:15', 'Out For Delivery', 'Out for delivery')]) } }
  if (awb.startsWith('SR-ZONED'))
    return { json: { [awb]: data('In Transit', [act('2026-12-23T08:00:00+05:30', 'Picked Up', 'Shipment picked up'), act('2026-12-23T04:30:00Z', 'In Transit', 'Bag received')]) } }
  if (awb.startsWith('SR-BADDATE')) return { json: { [awb]: data('In Transit', [{ date: 'not a date', status: 'In Transit' }], { track_url: undefined, etd: undefined }) } }
  if (awb.startsWith('SR-KEYORDER')) {
    // Written by hand so the number key comes second on the wire; JS still lists it first.
    const first = JSON.stringify(data('Delivered', [act('2026-12-24 14:05:00', 'Delivered', 'Delivered')]))
    const second = JSON.stringify(data('Shipped', [act('2026-12-22 10:00:00', 'Shipped', 'Shipped')]))
    return { text: `{${JSON.stringify(awb)}:${first},"12":${second}}`, headers: { 'content-type': 'application/json' } }
  }
  return {
    json: {
      [awb]: data('In Transit', [act('2026-12-23 11:30:00', 'In Transit', 'Shipment in transit', 'Delhi Hub'), act('2026-12-22 18:00:00', 'Picked Up', 'Shipment picked up')]),
    },
  }
}

function cancelAwb(awb: string): FakeAnswer {
  if (awb.startsWith('SR-NOCANCEL')) return { json: { status_code: 400, message: 'Cannot cancel, shipment already picked up' } }
  if (awb.startsWith('SR-CANCEL400')) return { status: 400, json: { message: 'AWB not found' } }
  if (awb.startsWith('SR-CANCELERR')) return { json: { errors: { awb: ['The selected awb is invalid.'] } } }
  if (awb.startsWith('SR-CANCELSTR')) return { json: { errors: 'Shipment in transit' } }
  if (awb.startsWith('SR-CANCEL404')) return { status: 404, text: '' }
  if (awb.startsWith('SR-CANCELDOWN')) return { status: 500, text: 'upstream down' }
  return { json: { message: 'Bulk Shipment cancellation is in progress. Please wait for 24 hours.' } }
}

function assignAwb(b: Record<string, unknown>): FakeAnswer {
  const id = Number(b.shipment_id)
  const s = scenario(id)
  if (s === 71) return { json: { awb_assign_status: 0, message: 'Selected courier is not serviceable for this shipment' } }
  const courierId = b.courier_id ?? 10
  const awb = b.is_return === 1 ? `SRRET${id}` : `SRFAKE${id}`
  return {
    json: {
      awb_assign_status: 1,
      response: {
        data: {
          awb_code: awb,
          courier_company_id: s === 74 ? ` ${courierId} ` : courierId,
          courier_name: courierId === 20 ? 'Bluedart Air' : 'Delhivery Surface',
          shipment_id: id,
          assigned_date_time: { date: '2026-12-25 10:00:00.000000', timezone_type: 3, timezone: 'Asia/Kolkata' },
        },
      },
    },
  }
}

function label(b: Record<string, unknown>): FakeAnswer {
  const id = Number((b.shipment_id as unknown[] | undefined)?.[0])
  const s = scenario(id)
  if (s === 72) return { status: 500, text: 'label service down' }
  if (s === 74) return { json: { label_created: 1, response: { label_url: `https://fake-labels.shiprocket.in/${id}.pdf` } } }
  return { json: { label_created: 1, label_url: `https://fake-labels.shiprocket.in/${id}.pdf`, response: '' } }
}

function pickup(b: Record<string, unknown>): FakeAnswer {
  const ids = (b.shipment_id as unknown[] | undefined) ?? []
  const s = scenario(ids[0])
  if (s === 73) return { json: { pickup_status: 0, message: 'Already in Pickup Queue.' } }
  if (s === 76) return { json: { pickup_status: '0', response: { data: '  Pickup location is not verified  ' } } }
  if (s === 77) return { json: { pickup_status: 1, response: { pickup_scheduled_date: '2026-12-26 10:00:00' } } }
  return { json: { pickup_status: 1, response: { pickup_scheduled_date: '2026-12-26 10:00:00', pickup_token_number: ' Reference No: 194582 ', status: 3, data: 'Pickup is confirmed' } } }
}

function orderShow(orderId: number): FakeAnswer {
  const s = scenario(orderId - 1_000_000)
  if (s === 75) return { json: { data: { id: orderId, awb_data: { charges: null } } } }
  return { json: { data: { id: orderId, awb_data: { awb: `SRFAKE${orderId - 1_000_000}`, charges: { freight_charges: '82.60', applied_weight_amount: '82.6', cod_charges: s === 74 ? '30' : '0' } } } } }
}

export function handle(req: FakeRequest): FakeAnswer {
  if (!req.path.startsWith(PREFIX)) return { status: 404, json: { message: `fake shiprocket: no route ${req.method} ${req.path}` } }
  const path = req.path.slice(PREFIX.length)
  const b = req.method === 'POST' ? body(req) : {}

  if (req.method === 'POST' && path === '/auth/login') {
    const email = str(b.email)
    if (email.startsWith('sr-badlogin')) return { status: 401, json: { message: 'Invalid email and password combination', status_code: 401 } }
    if (email.startsWith('sr-loginrefuse')) return { status: 400, json: { message: 'Invalid email and password combination', status_code: 400 } }
    if (email.startsWith('sr-logindown')) return { status: 500, text: 'upstream down' }
    if (email.startsWith('sr-notoken')) return { json: { message: 'Account suspended' } }
    return { json: { id: 1, first_name: 'API', email, company_id: 1, created_at: '2026-01-01 00:00:00', token: 'fake-sr-token' } }
  }
  // Wallet card (money helper): a balance with a third decimal, to check the rounding to paise.
  if (req.method === 'GET' && path === '/account/details/wallet-balance') return { json: { data: { balance_amount: '1234.565' } } }
  if (req.method === 'GET' && path === '/courier/serviceability/') return serviceability(req)
  if (req.method === 'POST' && path === '/orders/create/adhoc') return createOrder(str(b.billing_customer_name), str(b.order_id))
  if (req.method === 'POST' && path === '/orders/create/return') return createOrder(str(b.pickup_customer_name), str(b.order_id))
  if (req.method === 'POST' && path === '/courier/assign/awb') return assignAwb(b)
  if (req.method === 'POST' && path === '/courier/generate/label') return label(b)
  if (req.method === 'POST' && path === '/courier/generate/pickup') return pickup(b)
  if (req.method === 'GET' && path.startsWith('/orders/show/')) return orderShow(Number(path.slice('/orders/show/'.length)))
  if (req.method === 'GET' && path.startsWith('/courier/track/awb/')) return trackingFor(decodeURIComponent(path.slice('/courier/track/awb/'.length)))
  if (req.method === 'POST' && path === '/orders/cancel/shipment/awbs') return cancelAwb(str((b.awbs as unknown[] | undefined)?.[0]))
  if (req.method === 'POST' && path === '/orders/cancel') {
    const id = (b.ids as unknown[] | undefined)?.[0]
    if (id === 666) return { status: 400, json: { message: 'Order cannot be cancelled as it is already shipped' } }
    return { json: { status: 200, message: 'Order cancelled successfully' } }
  }
  if (req.method === 'POST' && path === '/ndr/reattempt') {
    const awb = str(b.awb)
    if (awb.startsWith('SR-NDRFAIL')) return { json: { error: 'NDR action not allowed for this AWB' } }
    if (awb.startsWith('SR-NDRDOWN')) return { status: 500, text: 'upstream down' }
    return { json: { message: 'Reattempt request raised successfully', ndr_raised: true } }
  }
  return { status: 404, json: { message: `fake shiprocket: no route ${req.method} ${path}` } }
}
