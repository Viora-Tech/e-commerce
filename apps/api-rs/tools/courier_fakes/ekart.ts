/**
 * Fake Ekart (packages/shipping-ekart): answers shaped as its wire types in `mapping.ts`
 * (`TokenResponse`, `PincodeResponse`, `RouteOption[]`, `CreateResponse`, `CancelResponse`,
 * `Acknowledgement`, `TrackResponse`). Never a real Ekart. Something in each request decides the
 * answer, so TS and api-rs get the same one. All values are made up.
 *
 * Login (`/integrations/v2/auth/token/{client_id}`, by the client id):
 *   auth       HTTP 401 (verifyCredentials' "rejected the client id" branch)
 *   notoken    { token_type } with no access_token (an `auth` failure with Ekart's own words)
 *   down       HTTP 500
 *   short      a token valid 60 s: inside the 5 min margin, so every call logs in again
 *   revoked    the first token of each side is refused (401) on data calls; the next login's works
 *   anyone else: token `fake-<client id>-<n>`, 24 h
 *
 * PIN lookup (`/api/v2/serviceability/{pin}`):
 *   400003  not serviceable, with a remark;  400013 not serviceable, no remark
 *   400004  HTTP 500;  400006 forward drop, no COD;  400010 status true but forward_drop false
 *   anything else: serviceable with COD
 *
 * Route lookup (`/data/v3/serviceability`, by `dropPincode`):
 *   400007  HTTP 500 (checkServiceability still says serviceable, no transit days)
 *   400008  [] (quoteRate answers null);  400011 a non-list answer
 *   anything else: three groups (one free, left out of quotes), TAT 2-4 and 3-6 days
 *
 * Booking (`PUT /api/v1/package/create`, by `consignee_name`'s first word, upper-cased):
 *   REFUSE    { status: false, remark: 'Pincode not serviceable' };  NOREMARK  { status: false }
 *   NOWBN     booked without barcodes (providerRef falls back to the tracking id)
 *   DOWN / BAD   HTTP 500 / HTTP 400 with a reason
 *   anyone else: tracking id `EK<order digits>` (`EKR<digits>` for a return), wbn `WBN<digits>`
 *
 * Tracking (`/api/v1/track/{id}`, no token, by prefix): EK-TRANSIT-*, EK-DELIVERED-*, EK-NDR-*
 * (an attempt with ndrStatus), EK-FLAT-* (no details list: the top-level scan), EK-NONE-* (no
 * record), EK-DOWN-* (HTTP 500); anything else in transit with one scan.
 *
 * Cancel (`tracking_id`): EK-NOCANCEL-* refused, EK-BARE-* a bare ack, EK-DOWN-* HTTP 500,
 * else `{ data: [ack] }`.
 *
 * NDR (`wbn`): EK-NDRREFUSE-* { status: false, remark }, EK-NDRDOWN-* HTTP 500, else accepted.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['app.elite.ekartlogistics.in']

/** Logins per side and client id (the `revoked` account refuses the first token). */
let logins = new Map<string, number>()

export function reset() {
  logins = new Map()
}

const bodyOf = (req: FakeRequest): Record<string, unknown> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}

const down = (): FakeAnswer => ({ status: 500, text: 'upstream down' })
const digits = (s: string) => s.replace(/\D/g, '')

function login(req: FakeRequest, clientId: string): FakeAnswer {
  if (clientId === 'auth') return { status: 401, json: { message: 'Invalid credentials' } }
  if (clientId === 'down') return down()
  if (clientId === 'notoken') return { json: { token_type: 'Bearer' } }
  const key = `${req.side}:${clientId}`
  const n = (logins.get(key) ?? 0) + 1
  logins.set(key, n)
  return {
    json: {
      access_token: `fake-${clientId}-${n}`,
      expires_in: clientId === 'short' ? 60 : 86400,
      token_type: 'Bearer',
    },
  }
}

/** A data call's token is refused when it is the `revoked` account's first one. */
const refused = (req: FakeRequest) => (req.headers.authorization ?? '') === 'Bearer fake-revoked-1'

function pincode(pin: string): FakeAnswer {
  if (pin === '400003') return { json: { status: false, remark: 'Pincode not serviceable' } }
  if (pin === '400013') return { json: { status: false } }
  if (pin === '400004') return down()
  const details = {
    cod: pin !== '400006',
    max_cod_amount: 50000,
    forward_pickup: true,
    forward_drop: pin !== '400010',
    reverse_pickup: true,
    reverse_drop: true,
  }
  return { json: { status: true, remark: 'Serviceable', details } }
}

function routes(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const drop = String(b.dropPincode ?? '')
  if (drop === '400007') return down()
  if (drop === '400008') return { json: [] }
  if (drop === '400011') return { json: { message: 'no groups' } }
  const cod = b.paymentType === 'COD'
  return {
    json: [
      {
        tat: { min: 3, max: 6 },
        courierGroup: 'Surface',
        forwardDeliveredCharges: {
          forwardFreight: '62.00',
          forwardFuelSurcharge: '6.20',
          codCharges: cod ? '30.00' : '0',
          deliveredTotalTax: '12.28',
          totalForwardDeliveredEstimate: cod ? '110.48' : '80.48',
        },
      },
      {
        tat: { min: 2, max: 4 },
        courierGroup: 'Express',
        forwardDeliveredCharges: { totalForwardDeliveredEstimate: cod ? '141.6' : '111.6' },
      },
      { tat: { min: 1 }, courierGroup: 'Promo', forwardDeliveredCharges: { totalForwardDeliveredEstimate: '0' } },
    ],
  }
}

function booking(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const who = String(b.consignee_name ?? '').split(' ')[0]?.toUpperCase() ?? ''
  if (who === 'DOWN') return down()
  if (who === 'BAD') return { status: 400, json: { message: 'drop_location.pin is invalid' } }
  if (who === 'REFUSE') return { json: { status: false, remark: 'Pincode not serviceable' } }
  if (who === 'NOREMARK') return { json: { status: false } }
  const n = digits(String(b.order_number ?? '')) || '1'
  const tracking = b.payment_mode === 'Pickup' ? `EKR${n}` : `EK${n}`
  const ack = { status: true, remark: 'Shipment created', tracking_id: tracking, vendor: 'Ekart' }
  return { json: who === 'NOWBN' ? ack : { ...ack, barcodes: { wbn: `WBN${n}` } } }
}

const ms = (iso: string) => Date.parse(iso)

function track(id: string): FakeAnswer {
  if (id.startsWith('EK-DOWN')) return down()
  if (id.startsWith('EK-NONE')) return { json: { _id: id } }
  const edd = ms('2026-12-30T12:00:00.000Z')
  if (id.startsWith('EK-FLAT')) {
    return {
      json: {
        _id: id,
        edd,
        track: { status: 'Out For Delivery', ctime: ms('2026-12-27T04:10:00.000Z'), desc: 'Out for delivery', location: 'Andheri Hub' },
      },
    }
  }
  const booked = { status: 'Order Placed', ctime: ms('2026-12-24T06:00:00.000Z'), desc: 'Order placed', location: 'Bhiwandi' }
  const picked = { status: 'Picked Up', ctime: ms('2026-12-25T09:30:00.000Z'), desc: '', location: 'Bhiwandi' }
  const moving = { status: 'In Transit', ctime: ms('2026-12-26T01:15:00.000Z'), desc: 'Reached hub', location: 'Mumbai Hub' }
  if (id.startsWith('EK-DELIVERED')) {
    const done = { status: 'Delivered', ctime: ms('2026-12-27T11:45:00.000Z'), desc: 'Delivered to consignee', location: 'Andheri' }
    return { json: { _id: id, edd, track: { ...done, details: [done, moving, booked, picked] } } }
  }
  if (id.startsWith('EK-NDR')) {
    const miss = {
      status: 'Undelivered',
      ctime: ms('2026-12-27T13:00:00.000Z'),
      desc: 'Customer Unavailable',
      location: 'Andheri',
      ndrStatus: 'CNA',
    }
    return { json: { _id: id, track: { ...miss, details: [booked, miss, moving] } } }
  }
  return { json: { _id: id, edd, track: { ...moving, details: id.startsWith('EK-TRANSIT') ? [moving, booked, picked] : [moving] } } }
}

function cancel(req: FakeRequest): FakeAnswer {
  const id = new URLSearchParams(req.query).get('tracking_id') ?? ''
  if (id.startsWith('EK-DOWN')) return down()
  if (id.startsWith('EK-NOCANCEL')) return { json: { data: [{ status: false, remark: 'Shipment already picked up', tracking_id: id }] } }
  if (id.startsWith('EK-BARE')) return { json: { status: true, remark: 'Cancelled', tracking_id: id } }
  return { json: { data: [{ status: true, remark: 'Cancelled', tracking_id: id }] } }
}

function ndr(req: FakeRequest): FakeAnswer {
  const wbn = String(bodyOf(req).wbn ?? '')
  if (wbn.startsWith('EK-NDRDOWN')) return down()
  if (wbn.startsWith('EK-NDRREFUSE')) return { json: { status: false, remark: 'Date must be within the next 7 days' } }
  return { json: { status: true, remark: 'Action recorded', tracking_id: wbn } }
}

export function handle(req: FakeRequest): FakeAnswer {
  const path = req.path
  if (req.method === 'POST' && path.startsWith('/integrations/v2/auth/token/')) {
    return login(req, decodeURIComponent(path.slice('/integrations/v2/auth/token/'.length)))
  }
  if (req.method === 'GET' && path.startsWith('/api/v1/track/')) {
    return track(decodeURIComponent(path.slice('/api/v1/track/'.length)))
  }
  if (!(req.headers.authorization ?? '').startsWith('Bearer ')) return { status: 401, json: { message: 'Missing token' } }
  if (refused(req)) return { status: 401, json: { message: 'Token revoked' } }
  if (req.method === 'GET' && path.startsWith('/api/v2/serviceability/')) {
    return pincode(decodeURIComponent(path.slice('/api/v2/serviceability/'.length)))
  }
  const route = `${req.method} ${path}`
  switch (route) {
    case 'POST /data/v3/serviceability':
      return routes(req)
    case 'PUT /api/v1/package/create':
      return booking(req)
    case 'DELETE /api/v1/package/cancel':
      return cancel(req)
    case 'POST /api/v2/package/ndr':
      return ndr(req)
    case 'POST /api/v1/package/label':
      return { bytes: new TextEncoder().encode('%PDF-1.4 fake ekart label'), headers: { 'content-type': 'application/pdf' } }
    case 'POST /data/v2/generate/manifest':
      return { json: { manifestNumber: 7001, manifestDownloadUrl: 'https://app.elite.ekartlogistics.in/manifest/7001.pdf' } }
    default:
      return { status: 404, json: { message: `fake ekart: no route ${route}` } }
  }
}
