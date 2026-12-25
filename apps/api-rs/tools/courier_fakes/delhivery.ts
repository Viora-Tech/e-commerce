/**
 * Fake Delhivery (packages/shipping-delhivery): answers shaped as its types (`TrackResponse`,
 * `CancelResponse`, `NdrUpdateResponse`) and tests describe. The waybill decides the answer, so
 * TS and api-rs always get the same one:
 *   DLV-TRANSIT-*    in transit, two scans (India time, no zone)
 *   DLV-DELIVERED-*  delivered, with an expected date
 *   DLV-NDR-*        last scan "Consignee not available" (a failed delivery)
 *   DLV-RTO-*        returned to origin
 *   DLV-ZONED-*      scan times that name their zone
 *   DLV-NONE-*       no record (empty ShipmentData)
 *   DLV-DOWN-*       HTTP 500;  DLV-AUTH-* HTTP 401;  DLV-REFUSE-* HTTP 400 with a reason
 *   DLV-NOCANCEL-*   cancel refused ({ status: false, remark })
 *   DLV-NDRFAIL-*    NDR action refused ({ success: false, error })
 *
 * Label (`GET /api/p/packing_slip?wbns=`), by waybill:
 *   DLV-PDF-*        streams the PDF itself (content-type application/pdf, bytes start %PDF)
 *   DLV-B64-*        the PDF inline as base64 (`pdf_encoding`)
 *   DLV-NOTREADY-*   no package yet ({ packages: [], packages_found: 0 }): "label not ready"
 *   DLV-OTHER-*      no package, with Delhivery's words (`rmk`): a refusal
 *   DLV-BADLINK-*    a `pdf_download_link` whose file is an HTML page (not a PDF)
 *   anything else    a `pdf_download_link` on this same host (`/fake-files/label/<wbn>.pdf`)
 *
 * Serviceability (`/c/api/pin-codes/json/?filter_codes=`), by destination PIN:
 *   799999 not served (empty delivery_codes);  682301 remarks "Embargo";  682302 an NSZ centre
 *   400099 prepaid only (cod "N");  500500 HTTP 500;  anything else COD + prepaid
 *   Authorization `Token FAKE-BAD-TOKEN` gets HTTP 401 here (verifyCredentials' auth branch).
 * Transit days (`/api/dc/expected_tat`), by destination_pin: 560099 HTTP 500 (swallowed, null);
 *   400099 tat 3.5 (rounds up to 4);  otherwise mot E 2 days, S 4 days.
 * Rates (`/api/kinko/v1/invoice/charges/.json`), by d_pin: 799999 total 0 (no price);
 *   500501 HTTP 500 (both modes fail: the first error is thrown);  560099 with md=E HTTP 400
 *   (only Surface comes back);  otherwise S itemised with gross_amount, E itemised with
 *   tax_data (pt=COD adds charge_COD to either).
 * Booking: `GET /waybill/api/bulk/json/` answers "9990000000001"; `POST /api/cmu/create.json`
 *   (form format=json&data=) books it unless pickup_location.name is FAKE-NO-WAREHOUSE (the
 *   "ClientWarehouse matching query does not exist" refusal) or FAKE-REFUSE, or the consignee
 *   PIN is 682301 (a package with status Fail and remarks).
 * Pickup request (`POST /fm/request/new/`), by pickup_location: FAKE-NO-WAREHOUSE HTTP 401
 *   unknown warehouse;  FAKE-PICKUP-EXISTS HTTP 400 "already exists";  FAKE-PR-EXIST 200
 *   { pr_exist: true };  FAKE-BAD-TIME HTTP 400 { pickup_time: [..] };  FAKE-AUTH HTTP 401 about
 *   credentials;  otherwise 201 { pickup_id: 4455, .. }.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['track.delhivery.com', 'staging-express.delhivery.com']

const scan = (at: string, type: string, status: string, instructions: string, location = 'Sonipat_Kundli_H (Haryana)') => ({
  ScanDetail: { Scan: status, ScanType: type, ScanDateTime: at, ScannedLocation: location, Instructions: instructions },
})

function shipmentFor(awb: string) {
  if (awb.startsWith('DLV-NONE')) return null
  const base = { AWB: awb, ExpectedDeliveryDate: '2026-12-28T23:59:59' }
  if (awb.startsWith('DLV-DELIVERED'))
    return {
      ...base,
      Status: { Status: 'Delivered', StatusType: 'DL', StatusDateTime: '2026-12-24T14:05:00' },
      Scans: [scan('2026-12-22T10:00:00', 'UD', 'Manifested', 'Shipment details manifested'), scan('2026-12-24T14:05:00.123', 'DL', 'Delivered', 'Delivered to consignee', 'Delhi_Okhla (Delhi)')],
    }
  if (awb.startsWith('DLV-NDR'))
    return {
      ...base,
      Status: { Status: 'Pending', StatusType: 'UD' },
      Scans: [scan('2026-12-22T10:00:00', 'UD', 'Manifested', 'Shipment details manifested'), scan('2026-12-24 18:20:00', 'UD', 'Pending', 'Consignee not available')],
    }
  if (awb.startsWith('DLV-RTO'))
    return { ...base, Status: { Status: 'RTO', StatusType: 'RT' }, Scans: [scan('2026-12-24T09:00:00', 'RT', 'In Transit', 'Returned to origin')] }
  if (awb.startsWith('DLV-ZONED'))
    return { ...base, Status: { Status: 'In Transit', StatusType: 'UD' }, Scans: [scan('2026-12-23T08:00:00+05:30', 'UD', 'In Transit', 'Shipment picked up'), scan('2026-12-23T04:30:00Z', 'UD', 'In Transit', 'Bag received')] }
  return {
    ...base,
    Status: { Status: 'In Transit', StatusType: 'UD', StatusDateTime: '2026-12-23T11:30:00' },
    Scans: [scan('23-12-2026 11:30', 'UD', 'In Transit', 'Shipment in transit'), scan('2026-12-22T10:00:00', 'UD', 'Manifested', 'Shipment details manifested')],
  }
}

const pdfBytes = (wbn: string) => new TextEncoder().encode(`%PDF-1.4\n% fake Delhivery label ${wbn}\n%%EOF\n`)
const pdfAnswer = (wbn: string): FakeAnswer => ({ bytes: pdfBytes(wbn), headers: { 'content-type': 'application/pdf' } })

function postalCode(pin: string) {
  const centre = { code: 'DLI', cn: 'Delhi_Okhla', s: '2020-01-01', e: '' }
  const base = { pin: Number(pin) || 0, cod: 'Y', pre_paid: 'Y', remarks: '', center: [centre] }
  if (pin === '682301') return { ...base, remarks: 'Embargo' }
  if (pin === '682302') return { ...base, center: [{ code: 'KOC', cn: 'Kochi_Old', s: '2019-01-01', e: '2024-03-01' }, { code: 'NSZ', cn: 'NSZ', s: '2024-03-01', e: '' }] }
  if (pin === '400099') return { ...base, cod: 'N' }
  return base
}

function charges(q: URLSearchParams) {
  const cod = q.get('pt') === 'COD'
  if (q.get('md') === 'E') {
    return cod
      ? [{ total_amount: 122.13, charge_DL: 60, charge_FSC: 11.5, charge_XYZ: 2, charge_COD: 30, tax_data: { IGST: 18.63 }, charged_weight: '1000' }]
      : [{ total_amount: 86.73, charge_DL: 60, charge_FSC: 11.5, charge_XYZ: 2, tax_data: { IGST: 13.23 }, charged_weight: '1000' }]
  }
  return cod
    ? [{ total_amount: 193.1, gross_amount: 163.64, charge_DL: 100, charge_FSC: 18.64, charge_COD: 45, charged_weight: Number(q.get('cgm')) }]
    : [{ total_amount: 140, gross_amount: 118.64, charge_DL: 100, charge_FSC: 18.64, charged_weight: Number(q.get('cgm')) }]
}

type CreatePayload = { shipments?: Array<{ waybill?: string; order?: string; pin?: string; payment_mode?: string }>; pickup_location?: { name?: string } }

function create(body: string): FakeAnswer {
  const data = JSON.parse(new URLSearchParams(body).get('data') ?? '{}') as CreatePayload
  const shipment: NonNullable<CreatePayload['shipments']>[number] = data.shipments?.[0] ?? {}
  const place = data.pickup_location?.name ?? ''
  if (place === 'FAKE-NO-WAREHOUSE')
    return { json: { success: false, package_count: 0, packages: [], rmk: 'Crashing while saving package due to exception \'ClientWarehouse matching query does not exist.\'. Package might have been partially saved.' } }
  if (place === 'FAKE-REFUSE' || shipment.pin === '682301')
    return { json: { success: false, package_count: 1, packages: [{ status: 'Fail', waybill: '', refnum: shipment.order, remarks: ['Pin not serviceable'] }], rmk: '' } }
  return {
    json: {
      success: true,
      package_count: 1,
      upload_wbn: 'UPL-FAKE-CREATE',
      packages: [{ status: 'Success', waybill: shipment.waybill, refnum: shipment.order, payment: shipment.payment_mode, remarks: [] }],
    },
  }
}

function packingSlip(host: string, wbn: string): FakeAnswer {
  if (wbn.startsWith('DLV-PDF')) return pdfAnswer(wbn)
  if (wbn.startsWith('DLV-B64')) return { json: { packages: [{ wbn, pdf_encoding: Buffer.from(pdfBytes(wbn)).toString('base64') }], packages_found: 1 } }
  if (wbn.startsWith('DLV-NOTREADY')) return { json: { packages: [], packages_found: 0 } }
  if (wbn.startsWith('DLV-OTHER')) return { json: { packages: [], packages_found: 0, rmk: 'Waybill does not belong to this client' } }
  const file = wbn.startsWith('DLV-BADLINK') ? `/fake-files/expired/${encodeURIComponent(wbn)}` : `/fake-files/label/${encodeURIComponent(wbn)}.pdf`
  return { json: { packages: [{ wbn, pdf_download_link: `https://${host}${file}` }], packages_found: 1 } }
}

function pickup(body: string): FakeAnswer {
  const b = JSON.parse(body || '{}') as { pickup_location?: string; pickup_time?: string; pickup_date?: string; expected_package_count?: number }
  switch (b.pickup_location) {
    case 'FAKE-NO-WAREHOUSE':
      return { status: 401, json: { pickup_location: 'Invalid Pickup Location ClientWarehouse matching query does not exist.' } }
    case 'FAKE-PICKUP-EXISTS':
      return { status: 400, json: { error: { message: 'Pickup request already exists for this slot', code: 'pr_exist' } } }
    case 'FAKE-PR-EXIST':
      return { json: { pr_exist: true } }
    case 'FAKE-BAD-TIME':
      return { status: 400, json: { pickup_time: ['Enter a valid time.'] } }
    case 'FAKE-AUTH':
      return { status: 401, json: { detail: 'Authentication credentials were not provided.' } }
    default:
      return {
        status: 201,
        json: { pickup_id: 4455, pickup_location: b.pickup_location, pickup_time: b.pickup_time, pickup_date: b.pickup_date, expected_package_count: b.expected_package_count, incoming_center_name: 'Sonipat_Kundli_H' },
      }
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  const q = new URLSearchParams(req.query)
  if (req.method === 'GET' && req.path === '/c/api/pin-codes/json/') {
    if (req.headers.authorization === 'Token FAKE-BAD-TOKEN') return { status: 401, json: { detail: 'Invalid token' } }
    const pin = q.get('filter_codes') ?? ''
    if (pin === '500500') return { status: 500, text: 'upstream down' }
    if (pin === '799999') return { json: { delivery_codes: [] } }
    return { json: { delivery_codes: [{ postal_code: postalCode(pin) }] } }
  }
  if (req.method === 'GET' && req.path === '/api/dc/expected_tat') {
    const dest = q.get('destination_pin')
    if (dest === '560099') return { status: 500, json: { success: false } }
    if (dest === '400099') return { json: { success: true, data: { tat: 3.5 } } }
    return { json: { success: true, data: { tat: q.get('mot') === 'E' ? 2 : 4 } } }
  }
  if (req.method === 'GET' && req.path === '/api/kinko/v1/invoice/charges/.json') {
    const dest = q.get('d_pin')
    if (dest === '799999') return { json: [{ total_amount: 0 }] }
    if (dest === '500501') return { status: 500, text: 'rate engine down' }
    if (dest === '560099' && q.get('md') === 'E') return { status: 400, json: { error: 'Express is not available on this route' } }
    return { json: charges(q) }
  }
  if (req.method === 'GET' && req.path === '/waybill/api/bulk/json/') return { json: '9990000000001' }
  if (req.method === 'POST' && req.path === '/api/cmu/create.json') return create(req.body)
  if (req.method === 'GET' && req.path === '/api/p/packing_slip') return packingSlip(req.host, q.get('wbns') ?? '')
  if (req.method === 'GET' && req.path.startsWith('/fake-files/label/')) return pdfAnswer(decodeURIComponent(req.path.slice('/fake-files/label/'.length)))
  if (req.method === 'GET' && req.path.startsWith('/fake-files/expired/')) return { text: '<html>expired</html>', headers: { 'content-type': 'text/html' } }
  if (req.method === 'POST' && req.path === '/fm/request/new/') return pickup(req.body)
  if (req.method === 'GET' && req.path === '/api/v1/packages/json/') {
    const waybills = (new URLSearchParams(req.query).get('waybill') ?? '').split(',')
    const first = waybills[0] ?? ''
    if (first.startsWith('DLV-DOWN')) return { status: 500, text: 'upstream down' }
    if (first.startsWith('DLV-AUTH')) return { status: 401, json: { detail: 'Invalid token' } }
    if (first.startsWith('DLV-REFUSE')) return { status: 400, json: { Error: 'Waybill format not recognised', rmk: 'bad waybill' } }
    return { json: { ShipmentData: waybills.flatMap((w) => (shipmentFor(w) ? [{ Shipment: shipmentFor(w) }] : [])) } }
  }
  if (req.method === 'POST' && req.path === '/api/p/edit') {
    const body = JSON.parse(req.body || '{}') as { waybill?: string }
    if (body.waybill?.startsWith('DLV-NOCANCEL')) return { json: { status: false, remark: 'Shipment already in transit, cannot cancel', waybill: body.waybill } }
    return { json: { status: true, remark: 'Shipment has been cancelled', waybill: body.waybill, order_id: 'FAKE' } }
  }
  if (req.method === 'POST' && req.path === '/api/p/update') {
    const body = JSON.parse(req.body || '{}') as { data?: Array<{ waybill?: string }> }
    if (body.data?.[0]?.waybill?.startsWith('DLV-NDRFAIL')) return { json: { success: false, error: 'NDR action not allowed for this waybill' } }
    return { json: { success: true, upl: 'UPL-FAKE-0001' } }
  }
  return { status: 404, json: { message: `fake delhivery: no route ${req.method} ${req.path}` } }
}
