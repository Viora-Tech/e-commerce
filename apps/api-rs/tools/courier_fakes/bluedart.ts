/**
 * Fake Blue Dart API Gateway (packages/shipping-bluedart): answers shaped as the wire types in
 * `api.ts` (`WaybillResult`, `PincodeResult`, `TransitResult`, `PickupResult`, `TrackResponse`)
 * and Blue Dart's error envelope. Never a real Blue Dart. Made-up values only.
 *
 * Token (`ClientID` header):
 *   auth-client   HTTP 401 (verifyCredentials' "rejected the keys" branch)
 *   down-client   HTTP 500
 *   anyone else   { JWTToken } with an `exp` a day ahead
 *
 * PIN lookup (`pinCode`, also the origin PIN for verifyCredentials):
 *   999999  HTTP 400 with `error-response` (an unknown PIN: not served, not a failure)
 *   400003  known PIN, every inbound flag "No" (not served)
 *   400004  HTTP 500
 *   400005  prepaid only (COD flags "No")
 *   400006  served, but the transit lookup answers IsError (no transit days)
 *   400007  served, transit answers an ISO date with a zone
 *   anything else: served, COD + prepaid; transit = pickup day + 2 days as /Date(ms)/
 *
 * Booking (`GenerateWayBill`, by the consignee name's first word, upper-cased):
 *   AREA     HTTP 400 "Invalid Origin Area" (adds the area hint)
 *   ISERROR  HTTP 200, IsError with a Status reason
 *   NOAWB    no AWBNo
 *   NOLABEL  AWBPrintContent null
 *   BYTES    AWBPrintContent as a byte array
 *   DOWN     HTTP 500
 *   anyone else: AWB `7` + the credit reference's digits, label as base64
 *
 * Cancel (`Request.AWBNo`): BD-NOCANCEL* refused ("Waybill already cancelled"); else cancelled.
 * Pickup (`request.CustomerName`): PKREFUSE* refused; PKNOTOKEN* no token; else TokenNumber 4242.
 * Tracking (`numbers`):
 *   BD-NONE*       no Shipment
 *   BD-DELIVERED*  DL with scans
 *   BD-OBJECT*     Shipment as an object, Scans as { ScanDetail: [...] }
 *   BD-AUTH*       HTTP 401 every time (the gateway mints again once, then gives up)
 *   anything else  IT, scans in `20-Sep-2026` + `HHmm` and `/Date(ms)/` forms
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['apigateway.bluedart.com', 'apigateway-sandbox.bluedart.com']

const bodyOf = (req: FakeRequest): Record<string, any> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, any>
  } catch {
    return {}
  }
}

const b64url = (s: string) => Buffer.from(s).toString('base64url')
const fakeJwt = () => `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86_400 }))}.fake-signature`
const FAKE_PDF = Buffer.from('%PDF-1.4\n% fake Blue Dart label\n%%EOF\n')
const refused = (info: string, status = 400): FakeAnswer => ({
  status,
  json: { 'error-response': [{ IsError: true, Status: [{ StatusCode: 'Invalid', StatusInformation: info }] }] },
})

function token(req: FakeRequest): FakeAnswer {
  const id = req.headers.clientid ?? ''
  if (id === 'auth-client') return { status: 401, json: { message: 'Unauthorized' } }
  if (id === 'down-client') return { status: 500, text: 'upstream down' }
  return { json: { JWTToken: fakeJwt() } }
}

function pincode(req: FakeRequest): FakeAnswer {
  const pin = String(bodyOf(req).pinCode ?? '')
  if (pin === '999999') return refused('Invalid Pincode')
  if (pin === '400004') return { status: 500, text: 'down' }
  const no = pin === '400003'
  const codNo = no || pin === '400005'
  const yn = (b: boolean) => (b ? 'No' : 'Yes')
  return {
    json: {
      GetServicesforPincodeResult: {
        AreaCode: 'BOM',
        ServiceCenterCode: 'BOM01',
        PincodeDescription: 'FAKE AREA',
        ApexInbound: yn(no),
        eTailPrePaidAirInbound: yn(no),
        eTailCODAirInbound: yn(codNo),
        eTailPrePaidGroundInbound: yn(no),
        eTailCODGroundInbound: yn(codNo),
        GroundInbound: yn(no),
        IsError: false,
        Status: [{ StatusCode: 'Valid', StatusInformation: '' }],
      },
    },
  }
}

function transit(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  if (b.pPinCodeTo === '400006') {
    return { json: { GetDomesticTransitTimeForPinCodeandProductResult: { IsError: true, Status: [{ StatusInformation: 'No transit time' }] } } }
  }
  if (b.pPinCodeTo === '400007') {
    return { json: { GetDomesticTransitTimeForPinCodeandProductResult: { IsError: false, ExpectedDateDelivery: '2099-01-05T10:00:00Z' } } }
  }
  const ms = Number(/\/Date\((-?\d+)/.exec(String(b.pPudate ?? ''))?.[1] ?? 0)
  return { json: { GetDomesticTransitTimeForPinCodeandProductResult: { IsError: false, ExpectedDateDelivery: `/Date(${ms + 2 * 86_400_000})/` } } }
}

function waybill(req: FakeRequest): FakeAnswer {
  const r = bodyOf(req).Request ?? {}
  const who = String(r.Consignee?.ConsigneeName ?? '').split(/\s+/)[0]?.toUpperCase() ?? ''
  const ref = String(r.Services?.CreditReferenceNo ?? '')
  const awb = `7${ref.replace(/\D/g, '').padEnd(9, '0').slice(0, 9)}`
  if (who === 'AREA') return refused('Invalid Origin Area for the given pincode')
  if (who === 'DOWN') return { status: 500, text: 'down' }
  if (who === 'ISERROR') {
    return { json: { GenerateWayBillResult: { IsError: true, Status: [{ StatusCode: 'Err', StatusInformation: ' Consignee mobile is invalid ' }] } } }
  }
  if (who === 'NOAWB') return { json: { GenerateWayBillResult: { IsError: false, AWBNo: '' } } }
  const content = who === 'NOLABEL' ? null : who === 'BYTES' ? Array.from(FAKE_PDF) : FAKE_PDF.toString('base64')
  return {
    json: {
      GenerateWayBillResult: {
        IsError: false,
        AWBNo: ` ${awb} `,
        AWBPrintContent: content,
        DestinationArea: 'BOM',
        DestinationLocation: 'FAKE',
        Status: [{ StatusCode: 'Valid', StatusInformation: 'Waybill Generation Sucessful' }],
      },
    },
  }
}

function cancel(req: FakeRequest): FakeAnswer {
  const awb = String(bodyOf(req).Request?.AWBNo ?? '')
  if (awb.startsWith('BD-NOCANCEL')) {
    return { json: { CancelWaybillResult: { IsError: true, Status: [{ StatusInformation: 'Waybill already cancelled' }] } } }
  }
  return { json: { CancelWaybillResult: { IsError: false, AWBNo: awb, Status: [{ StatusInformation: 'Waybill Cancelled' }] } } }
}

function pickup(req: FakeRequest): FakeAnswer {
  const name = String(bodyOf(req).request?.CustomerName ?? '')
  if (name.startsWith('PKREFUSE')) {
    return { json: { RegisterPickupResult: { IsError: 'true', Status: [{ StatusInformation: 'Pickup time is past the cut-off' }] } } }
  }
  if (name.startsWith('PKNOTOKEN')) return { json: { RegisterPickupResult: { IsError: false } } }
  return { json: { RegisterPickupResult: { IsError: false, TokenNumber: 4242 } } }
}

function tracking(req: FakeRequest): FakeAnswer {
  const awb = new URLSearchParams(req.query).get('numbers') ?? ''
  if (awb.startsWith('BD-AUTH')) return { status: 401, json: { message: 'Unauthorized' } }
  if (awb.startsWith('BD-NONE')) return { json: { ShipmentData: { Error: 'No data found' } } }
  const scans = [
    { ScanDetail: { Scan: 'Shipment Picked Up', ScanCode: '015', ScanType: 'PU', ScanDate: '20-Sep-2026', ScanTime: '1430', ScannedLocation: 'DELHI HUB' } },
    { ScanDetail: { Scan: 'Shipment In Transit', ScanType: 'IT', ScanDate: '/Date(1790000000000)/', ScannedLocation: 'MUMBAI HUB' } },
  ]
  if (awb.startsWith('BD-DELIVERED')) {
    scans.push({ ScanDetail: { Scan: 'Shipment Delivered', ScanType: 'DL', ScanDate: '23 September 2026', ScanTime: '11:05', ScannedLocation: 'MUMBAI' } })
    return { json: { ShipmentData: { Shipment: [{ WaybillNo: awb, Status: 'SHIPMENT DELIVERED', StatusType: 'DL', Scans: scans }] } } }
  }
  if (awb.startsWith('BD-OBJECT')) {
    return {
      json: {
        ShipmentData: {
          Shipment: { WaybillNo: awb, Status: 'In Transit', StatusType: 'IT', ExpectedDeliveryDate: '25-Sep-2026', Scans: { ScanDetail: scans.map((s) => s.ScanDetail) } },
        },
      },
    }
  }
  return {
    json: { ShipmentData: { Shipment: [{ WaybillNo: awb, Status: 'In Transit', StatusType: 'IT', ExpectedDeliveryDate: '/Date(1790500000000)/', Scans: scans }] } },
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  const route = `${req.method} ${req.path}`
  switch (route) {
    case 'GET /in/transportation/token/v1/login':
      return token(req)
    case 'POST /in/transportation/finder/v1/GetServicesforPincode':
      return pincode(req)
    case 'POST /in/transportation/transit/v1/GetDomesticTransitTimeForPinCodeandProduct':
      return transit(req)
    case 'POST /in/transportation/waybill/v1/GenerateWayBill':
      return waybill(req)
    case 'POST /in/transportation/waybill/v1/CancelWaybill':
      return cancel(req)
    case 'POST /in/transportation/pickup/v1/RegisterPickup':
      return pickup(req)
    case 'GET /in/transportation/tracking/v1':
      return tracking(req)
    default:
      return { status: 404, json: { message: `fake bluedart: no route ${route}` } }
  }
}
