/**
 * Fake Shadowfax (packages/shipping-shadowfax): answers shaped as its wire types in `mapping.ts`
 * (`ServiceabilityRow[]`, `ForwardCreateResponse`, `ReverseCreateResponse`, `LabelResponse`,
 * `ForwardTrackResponse`, `ReverseTrackResponse`, `CancelResponse`, `UpdateResponse`). Never a
 * real Shadowfax. Something in each request decides the answer, so TS and api-rs get the same
 * one. All values are made up. (No route answers 304: a 304 cannot carry a body here.)
 *
 * Whole account (the key after `Token `): `auth` -> HTTP 401 on every route.
 *
 * Serviceability (`pincodes`, also the origin for verifyCredentials):
 *   400003  [] (not serviceable);  400004 HTTP 500;  400009 HTTP 404 with a message (read as
 *   "no": the adapter lets 400/404 through);  400012 HTTP 400 with errors
 *   anything else: the PIN as a number code (and a second row for another PIN)
 *
 * Forward booking (`/v3/clients/orders/`, by `customer_details.name`'s first word, upper-cased):
 *   REFUSE    HTTP 400 { message: 'Failure', errors: { ... } } (read, not an HTTP error)
 *   FAIL200   HTTP 200 { message: 'Failure', errors: 'Duplicate client_order_id' }
 *   NOERRORS  HTTP 200 { message: 'Order not created' } (the message is the reason)
 *   NOLABEL   booked; the label call then answers HTTP 500 (no labelUrl)
 *   DOWN      HTTP 500
 *   anyone else: AWB `SF<order digits>FPL` (NOLABEL: `SFNOLABEL<digits>`) and a label link
 *
 * Reverse booking (`/v3/clients/requests`, by `client_order_number`): RET-FAIL-* 'Failure' with
 * an errors string; RET-400-* HTTP 400 with field errors; RET-DOWN-* HTTP 500; else AWB
 * `R<digits>ZI`.
 *
 * Forward tracking (`/v4/clients/orders/{awb}/track/`): SF-TRANSIT-*, SF-DELIVERED-*, SF-NDR-*
 * (an `nc` attempt), SF-ZONED-* (stamps with a zone), SF-DOWN-* HTTP 500; an AWB starting `R`
 * and SF-NONE-* answer HTTP 404. Reverse tracking (`/v4/clients/requests/{awb}`): `R<digit>...`
 * picked up with two states, R9NONE* HTTP 404; any other AWB HTTP 404.
 *
 * Cancel: forward (`/v3/clients/orders/cancel/`) SF-NOCANCEL-* responseCode 400, SF-DOWN-* HTTP
 * 500, an `R` AWB HTTP 404, else cancelled; reverse (`/v2/clients/requests/mark_cancel`)
 * R9NOCANCEL* responseCode 400, a non-`R` AWB HTTP 404, else cancelled.
 *
 * NDR (`/v3/clients/order_update/`, by `awb_number`): SF-NDRREFUSE-* 'Failure' with errors,
 * SF-NDR400-* HTTP 400, SF-NDRCODE-* responseCode 422, else accepted.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['dale.shadowfax.in', 'dale.staging.shadowfax.in']

const bodyOf = (req: FakeRequest): Record<string, unknown> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}

const down = (): FakeAnswer => ({ status: 500, text: 'upstream down' })
const notFound = (): FakeAnswer => ({ status: 404, json: { message: 'Not found' } })
const digits = (s: string) => s.replace(/\D/g, '')
const isReverse = (awb: string) => /^R\d/.test(awb)

function serviceability(req: FakeRequest): FakeAnswer {
  const pin = new URLSearchParams(req.query).get('pincodes') ?? ''
  if (pin === '400003') return { json: [] }
  if (pin === '400004') return down()
  if (pin === '400009') return { status: 404, json: { message: 'No pincodes found' } }
  if (pin === '400012') return { status: 400, json: { errors: { service: ['invalid'] } } }
  const code = Number(pin)
  return {
    json: [
      { code: Number.isFinite(code) ? code : pin, services: ['customer_delivery', 'customer_pickup'] },
      { code: 110001, services: ['customer_delivery'] },
    ],
  }
}

function forwardBooking(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const customer = (b.customer_details ?? {}) as Record<string, unknown>
  const who = String(customer.name ?? '').split(' ')[0]?.toUpperCase() ?? ''
  if (who === 'DOWN') return down()
  if (who === 'REFUSE') {
    return { status: 400, json: { message: 'Failure', errors: { customer_details: { pincode: ['Pincode not serviceable'] } } } }
  }
  if (who === 'FAIL200') return { json: { message: 'Failure', errors: 'Duplicate client_order_id' } }
  if (who === 'NOERRORS') return { json: { message: 'Order not created' } }
  const details = (b.order_details ?? {}) as Record<string, unknown>
  const clientOrderId = String(details.client_order_id ?? '')
  const n = digits(clientOrderId.split('-')[0] ?? '') || '1'
  const awb = who === 'NOLABEL' ? `SFNOLABEL${n}` : `SF${n}FPL`
  return { json: { message: 'Success', data: { awb_number: awb, client_order_id: clientOrderId, status: 'new' } } }
}

function label(req: FakeRequest): FakeAnswer {
  const awb = String(bodyOf(req).awb_number ?? '')
  if (awb.startsWith('SFNOLABEL')) return down()
  return { json: { message: 'Success', data: { label_url: `https://dale.shadowfax.in/labels/${awb}.pdf` } } }
}

function reverseBooking(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const ref = String(b.client_order_number ?? '')
  if (ref.startsWith('RET-DOWN')) return down()
  if (ref.startsWith('RET-FAIL')) return { json: { message: 'Failure', errors: 'Pincode not serviceable for pickup' } }
  if (ref.startsWith('RET-400')) return { status: 400, json: { message: 'Failure', errors: { address_attributes: { pincode: ['is invalid'] } } } }
  const n = digits(ref) || '1'
  return { json: { message: 'Success', client_request_id: `R${n}ZI`, client_order_number: ref, status: 'new' } }
}

function forwardTrack(awb: string): FakeAnswer {
  if (isReverse(awb) || awb.startsWith('SF-NONE')) return { status: 404, json: { message: 'Order not found' } }
  if (awb.startsWith('SF-DOWN')) return down()
  const order = {
    awb_number: awb,
    status: 'In Transit',
    status_id: 'in_transit',
    customer_track_url: `https://track.shadowfax.in/track?order=${awb}`,
    promised_delivery_date: '2026-12-30 18:00:00',
  }
  const created = { created: '2026-12-24 10:00:00', location: 'Bhiwandi', status_id: 'new', status: 'New', remarks: 'Order created' }
  const picked = { created: '2026-12-25 15:30:00', location: 'Bhiwandi', status_id: 'picked', status: 'Picked', remarks: '' }
  const moving = { created: '2026-12-26 08:15:00', location: 'Mumbai Hub', status_id: 'in_transit', status: 'In Transit', remarks: 'Reached hub' }
  if (awb.startsWith('SF-DELIVERED')) {
    const done = { created: '2026-12-27 17:45:00', location: 'Andheri', status_id: 'delivered', status: 'Delivered', remarks: 'Delivered' }
    return { json: { order_details: { ...order, status: 'Delivered', status_id: 'delivered' }, tracking_details: [done, moving, created, picked] } }
  }
  if (awb.startsWith('SF-NDR')) {
    const miss = { created: '2026-12-27 13:00:00', location: 'Andheri', status_id: 'nc', status: 'Not Contactable', remarks: 'Customer not contactable' }
    return { json: { order_details: { ...order, status_id: 'nc' }, tracking_details: [created, miss, moving] } }
  }
  if (awb.startsWith('SF-ZONED')) {
    const z = { created: '2026-12-26T08:15:00Z', location: 'Mumbai Hub', status_id: 'in_transit', remarks: 'Reached hub' }
    const y = { created: '2026-12-25T21:00:00+05:30', location: 'Bhiwandi', status_id: 'picked' }
    return { json: { order_details: { awb_number: awb, status_id: 'in_transit' }, tracking_details: [z, y] } }
  }
  const rows = awb.startsWith('SF-TRANSIT') ? [moving, created, picked] : [moving]
  return { json: { order_details: order, tracking_details: rows } }
}

function reverseTrack(awb: string): FakeAnswer {
  if (!isReverse(awb) || awb.startsWith('R9NONE')) return notFound()
  return {
    json: {
      client_request_id: awb,
      status: 'Picked',
      pickup_request_state_histories: [
        { created_at: '2026-12-26 11:00:00', current_location: 'Andheri', state: 'Picked', comment: 'Pickup done' },
        { created_at: '2026-12-25 09:00:00', current_location: '', state: 'Out For Pickup', comment: '' },
      ],
    },
  }
}

function forwardCancel(req: FakeRequest): FakeAnswer {
  const id = String(bodyOf(req).request_id ?? '')
  if (isReverse(id)) return notFound()
  if (id.startsWith('SF-DOWN')) return down()
  if (id.startsWith('SF-NOCANCEL')) return { json: { responseCode: 400, responseMsg: 'Order already delivered' } }
  return { json: { responseCode: 200, responseMsg: 'Order marked as cancelled' } }
}

function reverseCancel(req: FakeRequest): FakeAnswer {
  const id = String(bodyOf(req).request_id ?? '')
  if (!isReverse(id)) return notFound()
  if (id.startsWith('R9NOCANCEL')) return { json: { responseCode: 400, responseMsg: 'Pickup already completed' } }
  return { json: { message: 'Request marked as cancelled', responseCode: 200 } }
}

function orderUpdate(req: FakeRequest): FakeAnswer {
  const awb = String(bodyOf(req).awb_number ?? '')
  if (awb.startsWith('SF-NDRREFUSE')) return { json: { message: 'Failure', errors: { status: ['Invalid status transition'] } } }
  if (awb.startsWith('SF-NDR400')) return { status: 400, json: { message: 'Bad request', errors: 'Order is not on hold' } }
  if (awb.startsWith('SF-NDRCODE')) return { json: { message: 'Not updated', responseCode: 422 } }
  return { json: { message: 'Success', responseCode: 200 } }
}

export function handle(req: FakeRequest): FakeAnswer {
  const auth = req.headers.authorization ?? ''
  if (!auth.startsWith('Token ') || auth === 'Token auth') return { status: 401, json: { detail: 'Invalid token.' } }
  // The staging host and production share the `/api` prefix.
  const path = req.path.startsWith('/api/') ? req.path.slice(4) : req.path
  if (req.method === 'GET' && path.startsWith('/v4/clients/orders/') && path.endsWith('/track/')) {
    return forwardTrack(decodeURIComponent(path.slice('/v4/clients/orders/'.length, -'/track/'.length)))
  }
  if (req.method === 'GET' && path.startsWith('/v4/clients/requests/')) {
    return reverseTrack(decodeURIComponent(path.slice('/v4/clients/requests/'.length)))
  }
  const route = `${req.method} ${path}`
  switch (route) {
    case 'GET /v1/clients/serviceability/':
      return serviceability(req)
    case 'POST /v3/clients/orders/':
      return forwardBooking(req)
    case 'POST /client/generate_label/':
      return label(req)
    case 'POST /v3/clients/requests':
      return reverseBooking(req)
    case 'POST /v3/clients/orders/cancel/':
      return forwardCancel(req)
    case 'POST /v2/clients/requests/mark_cancel':
      return reverseCancel(req)
    case 'POST /v3/clients/order_update/':
      return orderUpdate(req)
    default:
      return { status: 418, json: { message: `fake shadowfax: no route ${route}` } }
  }
}
