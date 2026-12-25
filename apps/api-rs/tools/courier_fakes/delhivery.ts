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

export function handle(req: FakeRequest): FakeAnswer {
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
