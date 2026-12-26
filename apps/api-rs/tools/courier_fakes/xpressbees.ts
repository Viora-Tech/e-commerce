/**
 * Fake Xpressbees (packages/shipping-xpressbees): answers shaped as its wire types in
 * `mapping.ts` (`LoginResponse`, `ServiceabilityResponse`, `ShipmentResponse`, `TrackResponse`,
 * `SimpleResponse`). Never a real Xpressbees; emails, passwords and tokens are made up.
 *
 * Login (`POST /api/users/login`, by the email's local part):
 *   auth@...      HTTP 401 (verifyCredentials' "rejected the email/password")
 *   notoken@...   { status: false, message: 'Invalid email or password' }
 *   down@...      HTTP 500
 *   expired@...   logs in, but the first token is refused once (401) on the next call; the
 *                 adapter logs in again and retries (per side, cleared by reset)
 *   anyone else:  { status: true, data: 'fake-xb-token-<n>' }
 * Every other route wants `Authorization: Bearer fake-xb-token-<n>` (else HTTP 401).
 *
 * Serviceability (`POST /api/courier/serviceability`, by `destination`):
 *   400003  { status: false, message: 'Pincode not serviceable' }
 *   400004  HTTP 500;  400006 COD refused (prepaid only)
 *   anything else: Surface 0.5kg and Air (+ COD fee on a COD ask), and one free row (left out)
 *
 * Booking (`POST /api/shipments2`, by the consignee's name, upper-cased):
 *   REJECT   { status: false, message: 'Pincode not serviceable' }
 *   NOAWB    { status: true, data: {} }
 *   DOWN / REFUSE   HTTP 500 / 400 with a reason
 *   anyone else: AWB `XB<order number digits>`, a label link, the asked courier id (or 1)
 *
 * Tracking (`GET /api/shipments2/track/{awb}`, by prefix):
 *   XB-TRANSIT-*    in transit, two scans "YYYY-MM-DD HH:mm" (out of order)
 *   XB-DELIVERED-*  delivered;  XB-RTO-* RTO with an "RT-IT" scan
 *   XB-NDR-*        an "UD" attempt scan without the word "undelivered"
 *   XB-CANCELLED-*  coarse status cancelled, last scan a pickup
 *   XB-NONE-*       { status: false, message: 'AWB not found' }
 *   XB-DOWN-*       HTTP 500
 *   anything else:  pending pickup, one scan
 *
 * Cancel (`POST /api/shipments2/cancel`, by `awb`): XB-NOCANCEL-* refused with a message;
 * XB-DOWN-* HTTP 500; else cancelled.
 *
 * NDR (`POST /api/ndr/create`, by the first action's `awb`): XB-NDRFAIL-* { status: false,
 * message: 'NDR window closed' }; XB-DOWN-* HTTP 500; else { status: true }.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['shipment.xpressbees.com']

/** Logins per side, so TS and api-rs are handed the same token names. */
const issued = new Map<string, number>()
/** Tokens handed out, per side, and which of them get refused once. */
const tokens = new Map<string, { account: string; refuseOnce: boolean }>()

export function reset() {
  issued.clear()
  tokens.clear()
}

const down = (): FakeAnswer => ({ status: 500, text: 'upstream down' })
const unauthorized = (): FakeAnswer => ({ status: 401, json: { status: false, message: 'Unauthorized' } })

const bodyOf = (req: FakeRequest): unknown => {
  try {
    return JSON.parse(req.body || '{}')
  } catch {
    return {}
  }
}

function login(req: FakeRequest): FakeAnswer {
  const body = bodyOf(req) as { email?: string }
  const account = (body.email ?? '').split('@')[0]?.toLowerCase() ?? ''
  if (account === 'auth') return unauthorized()
  if (account === 'down') return down()
  if (account === 'notoken') return { json: { status: false, message: 'Invalid email or password' } }
  const n = (issued.get(req.side) ?? 0) + 1
  issued.set(req.side, n)
  const token = `fake-xb-token-${n}`
  const firstForAccount = ![...tokens.entries()].some(([k, v]) => k.startsWith(`${req.side}:`) && v.account === account)
  tokens.set(`${req.side}:${token}`, { account, refuseOnce: account === 'expired' && firstForAccount })
  return { json: { status: true, data: token, message: 'Login successful' } }
}

function serviceability(req: FakeRequest): FakeAnswer {
  const body = bodyOf(req) as { destination?: string; payment_type?: string }
  const cod = body.payment_type === 'cod'
  switch (body.destination) {
    case '400003':
      return { json: { status: false, message: 'Pincode not serviceable' } }
    case '400004':
      return down()
    case '400006':
      if (cod) return { json: { status: false, message: 'COD not available' } }
  }
  const codFee = cod ? 35 : 0
  return {
    json: {
      status: true,
      data: [
        { id: '1', name: 'Surface Xpressbees 0.5 K.G', freight_charges: 54, cod_charges: codFee, total_charges: 54 + codFee, chargeable_weight: 500 },
        { id: 6, name: 'Air Xpressbees 0.5 K.G', freight_charges: '82.5', cod_charges: String(codFee), total_charges: String(82.5 + codFee), chargeable_weight: '500' },
        { id: '12298', name: 'Free row', freight_charges: 0, cod_charges: 0, total_charges: 0, chargeable_weight: 0 },
      ],
    },
  }
}

function shipment(req: FakeRequest): FakeAnswer {
  const body = bodyOf(req) as { order_number?: string; courier_id?: string; consignee?: { name?: string } }
  const name = (body.consignee?.name ?? '').split(' ')[0]?.toUpperCase() ?? ''
  if (name === 'REJECT') return { json: { status: false, message: 'Pincode not serviceable' } }
  if (name === 'NOAWB') return { json: { status: true, data: {} } }
  if (name === 'DOWN') return down()
  if (name === 'REFUSE') return { status: 400, json: { status: false, message: 'Invalid consignee phone' } }
  const awb = `XB${(body.order_number ?? '').replace(/\D/g, '') || '0'}`
  return {
    json: {
      status: true,
      data: {
        order_id: 9001,
        shipment_id: 7001,
        awb_number: awb,
        courier_id: body.courier_id ?? '1',
        courier_name: 'Surface Xpressbees 0.5 K.G',
        status: 'booked',
        label: `https://shipment.xpressbees.com/labels/${awb}.pdf`,
      },
    },
  }
}

function track(awb: string): FakeAnswer {
  if (awb.startsWith('XB-DOWN-')) return down()
  if (awb.startsWith('XB-NONE-')) return { json: { status: false, message: 'AWB not found' } }
  const data = (status: string, history: Array<Record<string, string>>) => ({ json: { status: true, data: { awb_number: awb, status, history } } })
  if (awb.startsWith('XB-TRANSIT-')) {
    return data('in transit', [
      { status_code: 'IT', location: 'Bhiwandi Hub', event_time: '2026-12-21 09:15', message: 'Shipment in transit' },
      { status_code: 'PU', location: 'Delhi', event_time: '2026-12-20 18:40', message: 'Shipment picked up' },
    ])
  }
  if (awb.startsWith('XB-DELIVERED-')) {
    return data('delivered', [
      { status_code: 'PU', location: 'Delhi', event_time: '2026-12-20 18:40', message: 'Shipment picked up' },
      { status_code: 'DL', location: 'Mumbai', event_time: '2026-12-23 13:02:11', message: 'Delivered' },
    ])
  }
  if (awb.startsWith('XB-RTO-')) {
    return data('rto in transit', [
      { status_code: 'UD', location: 'Mumbai', event_time: '2026-12-22 17:00', message: 'Consignee refused' },
      { status_code: 'RT-IT', location: 'Mumbai', event_time: '2026-12-23 10:00', message: 'Return in transit' },
    ])
  }
  if (awb.startsWith('XB-NDR-')) {
    return data('exception', [{ status_code: 'UD', location: '', event_time: '2026-12-22 17:00', message: 'Consignee shifted' }])
  }
  if (awb.startsWith('XB-CANCELLED-')) {
    return data('cancelled', [{ status_code: 'PU', location: 'Delhi', event_time: '2026-12-20 18:40', message: 'Shipment picked up' }])
  }
  return data('pending pickup', [{ status_code: 'PP', location: 'Delhi', event_time: '2026-12-20 11:00', message: '' }])
}

export function handle(req: FakeRequest): FakeAnswer {
  const route = `${req.method} ${req.path}`
  if (route === 'POST /api/users/login') return login(req)
  const auth = req.headers.authorization ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const known = tokens.get(`${req.side}:${token}`)
  if (!known) return unauthorized()
  if (known.refuseOnce) {
    known.refuseOnce = false
    return unauthorized()
  }
  if (route === 'POST /api/courier/serviceability') return serviceability(req)
  if (route === 'POST /api/shipments2') return shipment(req)
  if (req.method === 'GET' && req.path.startsWith('/api/shipments2/track/')) {
    return track(decodeURIComponent(req.path.slice('/api/shipments2/track/'.length)))
  }
  if (route === 'POST /api/shipments2/cancel') {
    const awb = String((bodyOf(req) as { awb?: unknown }).awb ?? '')
    if (awb.startsWith('XB-DOWN-')) return down()
    if (awb.startsWith('XB-NOCANCEL-')) return { json: { status: false, message: 'Shipment already picked up, cannot cancel' } }
    return { json: { status: true, message: 'Shipment cancelled' } }
  }
  if (route === 'POST /api/ndr/create') {
    const list = bodyOf(req)
    const awb = String((Array.isArray(list) ? (list[0] as { awb?: unknown } | undefined)?.awb : '') ?? '')
    if (awb.startsWith('XB-DOWN-')) return down()
    if (awb.startsWith('XB-NDRFAIL-')) return { json: { status: false, message: 'NDR window closed' } }
    return { json: { status: true, message: 'NDR created' } }
  }
  if (route === 'POST /api/shipments2/manifest') {
    return { json: { status: true, data: 'https://shipment.xpressbees.com/manifests/fake.pdf' } }
  }
  return { status: 404, json: { message: `fake xpressbees: no route ${route}` } }
}
