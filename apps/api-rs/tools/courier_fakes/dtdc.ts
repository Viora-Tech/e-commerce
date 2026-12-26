/**
 * Fake DTDC (packages/shipping-dtdc): the Shipsy booking API (softdata, label stream, cancel),
 * the separate tracking service (authenticate + getTrackDetails) and the public PIN lookup,
 * shaped as the wire types in `api.ts`. Never a real DTDC. Made-up values only.
 *
 * Whole account (`api-key` header): auth-key -> HTTP 401 on every Shipsy route.
 *
 * PIN lookup (`desPincode`):
 *   400003  SERVFLAG "N" (not served);  400004 HTTP 500;  400005 served, no COD service
 *   400006  two ZIPCODE_RESP rows, none for the asked PIN (not served)
 *   anything else: served, a COD service in SERV_LIST
 *
 * Booking (softdata, by `destination_details.name`'s first word, upper-cased):
 *   REFUSE    { data: [{ success: false, message: 'Pincode not serviceable' }] }
 *   NOREASON  { status: 'FAILED' } with nothing else ("no detail returned")
 *   DOWN      HTTP 500
 *   NOLABEL   booked as DNL<order>; its label answers HTTP 404 (booking stands, no label)
 *   JSONLABEL booked as DJS<order>; its label answers JSON with base64
 *   anyone else: booked as D<order>, the label is a PDF stream
 *
 * Label (`reference_number`): KOOMERCE-KEY-CHECK -> HTTP 404 "Consignment not found" (a good key).
 * Cancel (`AWBNo[0]`): D-NOCANCEL* -> { success: false, failures: [{ reason }] }; else cancelled.
 * Tracking login (`username`): baduser -> HTTP 401; jsonuser -> a JSON refusal; else a text token.
 * Tracking (`strcnno`):
 *   D-NONE*       statusFlag false
 *   D-DELIVERED*  delivered with three details
 *   D-AUTH*       HTTP 401 every time (logs in again once, then gives up)
 *   anything else in transit, details in ddMMyyyy + HHmm, an expected date
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['dtdcapi.shipsy.io', 'demodashboardapi.shipsy.in', 'blktracksvc.dtdc.com', 'smarttrack.ctbsplus.dtdc.com']

const bodyOf = (req: FakeRequest): Record<string, any> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, any>
  } catch {
    return {}
  }
}
const params = (req: FakeRequest) => new URLSearchParams(req.query)
const FAKE_PDF = Buffer.from('%PDF-1.4\n% fake DTDC label\n%%EOF\n')
const unauthorized = (): FakeAnswer => ({ status: 401, json: { message: 'Invalid api key' } })

function pincode(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const pin = String(b.desPincode ?? '')
  if (pin === '400004') return { status: 500, text: 'down' }
  if (pin === '400006') {
    return { json: { ZIPCODE_RESP: [{ PIN: '110001', SERVFLAG: 'Y' }, { PIN: '110002', SERVFLAG: 'Y' }], SERV_LIST: [] } }
  }
  return {
    json: {
      ZIPCODE_RESP: [{ PIN: pin, SERVFLAG: pin === '400003' ? 'N' : ' Y ', MESSAGE: 'Fake' }],
      SERV_LIST: [{ NAME: 'PRIORITY', COD_Serviceable: pin === '400005' ? 'N' : 'Yes' }],
      SERV_LIST_DTLS: [{ NAME: 'GROUND EXPRESS', b2c_cod: 'N' }],
    },
  }
}

function softdata(req: FakeRequest): FakeAnswer {
  const c = (bodyOf(req).consignments ?? [])[0] ?? {}
  const who = String(c.destination_details?.name ?? '').split(/\s+/)[0]?.toUpperCase() ?? ''
  const order = String(c.customer_reference_number ?? '')
  if (who === 'DOWN') return { status: 500, text: 'down' }
  if (who === 'REFUSE') return { json: { status: 'OK', data: [{ success: false, message: 'Pincode not serviceable' }] } }
  if (who === 'NOREASON') return { json: { status: 'FAILED' } }
  const prefix = who === 'NOLABEL' ? 'DNL' : who === 'JSONLABEL' ? 'DJS' : 'D'
  return { json: { status: 'OK', data: [{ success: true, reference_number: `${prefix}${order}`, customer_reference_number: order }] } }
}

function label(req: FakeRequest): FakeAnswer {
  const ref = params(req).get('reference_number') ?? ''
  if (ref === 'KOOMERCE-KEY-CHECK' || ref.startsWith('DNL')) return { status: 404, json: { message: 'Consignment not found' } }
  if (ref.startsWith('DJS')) return { json: { status: 'OK', data: FAKE_PDF.toString('base64') } }
  return { bytes: FAKE_PDF, headers: { 'content-type': 'application/pdf' } }
}

function cancel(req: FakeRequest): FakeAnswer {
  const awb = String((bodyOf(req).AWBNo ?? [])[0] ?? '')
  if (awb.startsWith('D-NOCANCEL')) return { json: { status: 'OK', success: false, failures: [{ reference_number: awb, reason: 'Consignment already picked up' }] } }
  return { json: { status: 'OK', success: true } }
}

function authenticate(req: FakeRequest): FakeAnswer {
  const user = params(req).get('username') ?? ''
  if (user === 'baduser') return { status: 401, text: '' }
  if (user === 'jsonuser') return { json: { status: 'FAILED', message: 'Invalid user' } }
  return { text: ` fake-dtdc-token-${user} ` }
}

function track(req: FakeRequest): FakeAnswer {
  const cn = String(bodyOf(req).strcnno ?? '')
  if (cn.startsWith('D-AUTH')) return { status: 401, json: { message: 'token expired' } }
  if (cn.startsWith('D-NONE')) return { json: { statusCode: 200, statusFlag: false, status: 'FAILED', errorDetails: [{ name: 'strError', value: 'No data' }] } }
  const details = [
    { strCode: 'BKD', strAction: 'Booked', strOrigin: 'Delhi', strActionDate: '20092026', strActionTime: '1430', sTrRemarks: '' },
    { strCode: 'IT', strAction: 'In Transit', strOrigin: '', strDestination: 'Mumbai', strActionDate: '21092026', strActionTime: '09:05', sTrRemarks: 'Arrived at hub' },
  ]
  if (cn.startsWith('D-DELIVERED')) {
    details.push({ strCode: 'DLV', strAction: 'Delivered', strOrigin: 'Mumbai', strActionDate: '23092026', strActionTime: '1105', sTrRemarks: '' })
    return { json: { statusCode: 200, statusFlag: true, trackHeader: { strShipmentNo: cn, strStatus: 'Delivered' }, trackDetails: details } }
  }
  return {
    json: {
      statusCode: 200,
      statusFlag: true,
      trackHeader: { strShipmentNo: cn, strStatus: '', strExpectedDeliveryDate: '25092026' },
      trackDetails: details.reverse(),
    },
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  const route = `${req.method} ${req.path}`
  if (req.host.endsWith('shipsy.io') || req.host.endsWith('shipsy.in')) {
    if (req.headers['api-key'] === 'auth-key') return unauthorized()
  }
  switch (route) {
    case 'POST /ratecalapi/PincodeApiCall':
      return pincode(req)
    case 'POST /api/customer/integration/consignment/softdata':
      return softdata(req)
    case 'GET /api/customer/integration/consignment/shippinglabel/stream':
      return label(req)
    case 'POST /api/customer/integration/consignment/cancel':
      return cancel(req)
    case 'GET /dtdc-api/api/dtdc/authenticate':
      return authenticate(req)
    case 'POST /dtdc-api/rest/JSONCnTrk/getTrackDetails':
      return track(req)
    default:
      return { status: 404, json: { message: `fake dtdc: no route ${route}` } }
  }
}
