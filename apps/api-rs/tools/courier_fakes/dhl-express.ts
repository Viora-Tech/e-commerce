/**
 * Fake DHL Express (packages/shipping-dhl-express, MyDHL API): answers shaped as the wire types in
 * `dhl-express.ts` (`DhlRatesResponse`, `DhlShipmentResponse`, `DhlTrackingResponse`,
 * `DhlProblem`). Sandbox (`/mydhlapi/test`) and live (`/mydhlapi`) paths answer the same. Never a
 * real DHL; every value here is made up. Something in each request decides the answer, so TS and
 * api-rs get the same one.
 *
 * Whole account (the Basic-auth API key):
 *   auth-key      HTTP 401 on every route (verifyCredentials' "did not accept" branch)
 *
 * Rates (`customerDetails.receiverDetails.postalCode`):
 *   00001  HTTP 400 with `detail` + `additionalDetails` (rejected)
 *   00002  no products (not serviceable)
 *   00003  HTTP 500 with an HTML page (unavailable)
 *   00004  a product priced only in USD (left out)
 *   anything else: EXPRESS WORLDWIDE (BILLC INR, fuel + tax breakdown) and EXPRESS 12:00
 *
 * Shipments (`receiverDetails.contactInformation.fullName`, upper-cased):
 *   REFUSE    HTTP 400 "Commodity code missing" (rejected)
 *   NOAWB     {} (booked nothing)
 *   NOPICKUP  no dispatchConfirmationNumber (providerRef is the AWB)
 *   DOWN      HTTP 500
 *   anyone else: AWB 1234567890, pickup PRG201220123456, label + invoice PDFs, INR charge
 *
 * Tracking (the AWB in the path): 0000000000 HTTP 404 problem; 1111111111 delivered;
 * 2222222222 no events; anything else three scans out of order with offsets.
 *
 * Pickup cancel (DELETE /pickups/{ref}): ref ending in 9 -> HTTP 400 problem; else empty 200.
 * Address validate: postalCode 999999 -> HTTP 400 problem; else an address list.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['express.api.dhl.com']

const PDF = Buffer.from('%PDF-1.4\n% fake\n').toString('base64')

const keyOf = (req: FakeRequest): string => {
  const auth = req.headers.authorization ?? ''
  const token = auth.startsWith('Basic ') ? auth.slice(6) : ''
  return Buffer.from(token, 'base64').toString('utf8').split(':')[0] ?? ''
}

const bodyOf = (req: FakeRequest): Record<string, any> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, any>
  } catch {
    return {}
  }
}

const problem = (status: number, detail: string, extra: string[] = []): FakeAnswer => ({
  status,
  json: { instance: '/expressapi/fake', title: 'Bad request', status: String(status), detail, ...(extra.length ? { additionalDetails: extra } : {}) },
})

function rates(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const pin = String(b.customerDetails?.receiverDetails?.postalCode ?? '')
  if (pin === '00001') return problem(400, 'Multiple problems found, see Additional Details', ['The postal code is invalid', 'City name too short'])
  if (pin === '00002') return { json: { products: [] } }
  if (pin === '00003') return { status: 500, text: '<html><body>down</body></html>' }
  if (pin === '00004') {
    return {
      json: {
        products: [{ productName: 'EXPRESS WORLDWIDE', productCode: 'P', totalPrice: [{ currencyType: 'BILLC', priceCurrency: 'USD', price: 42.5 }] }],
      },
    }
  }
  return {
    json: {
      products: [
        {
          productName: 'EXPRESS WORLDWIDE NONDOC',
          productCode: 'P',
          weight: { volumetric: 0.6, provided: 0.5, unitOfMeasurement: 'metric' },
          totalPrice: [
            { currencyType: 'BILLC', priceCurrency: 'INR', price: 3456.78 },
            { currencyType: 'PULCL', priceCurrency: 'INR', price: 3456.78 },
          ],
          totalPriceBreakdown: [{ currencyType: 'BILLC', priceCurrency: 'INR', priceBreakdown: [{ typeCode: 'SPRQT', price: 2900.5 }, { typeCode: 'STTXA', price: 527.31 }] }],
          detailedPriceBreakdown: [
            {
              currencyType: 'BILLC',
              priceCurrency: 'INR',
              breakdown: [
                { name: 'EXPRESS WORLDWIDE', price: 2400.25 },
                { name: 'FUEL SURCHARGE', serviceCode: 'FF', price: 500.25 },
                { name: 'SHIPMENT INSURANCE', serviceCode: 'II', price: 0 },
                { name: 'EMERGENCY SITUATION', serviceCode: 'CR', price: 28.97 },
              ],
            },
          ],
          deliveryCapabilities: { totalTransitDays: '4' },
        },
        {
          productName: 'EXPRESS 12:00',
          productCode: 'Y',
          totalPrice: [{ priceCurrency: 'INR', price: 5100 }],
          deliveryCapabilities: { totalTransitDays: 3 },
        },
      ],
    },
  }
}

function shipments(req: FakeRequest): FakeAnswer {
  const b = bodyOf(req)
  const who = String(b.customerDetails?.receiverDetails?.contactInformation?.fullName ?? '').toUpperCase()
  if (who === 'REFUSE') return problem(400, 'Commodity code missing', ['Line item 1: commodity code is required'])
  if (who === 'DOWN') return { status: 500, text: 'upstream down' }
  if (who === 'NOAWB') return { json: {} }
  return {
    json: {
      shipmentTrackingNumber: '1234567890',
      ...(who === 'NOPICKUP' ? {} : { dispatchConfirmationNumber: 'PRG201220123456' }),
      trackingUrl: 'https://express.api.dhl.com/mydhlapi/shipments/1234567890/tracking',
      packages: [{ referenceNumber: 1, trackingNumber: 'JD0144549751510007712' }],
      documents: [
        { imageFormat: 'PDF', content: PDF, typeCode: 'label' },
        { imageFormat: 'PDF', content: PDF, typeCode: 'invoice' },
        { imageFormat: 'PNG', content: PDF, typeCode: 'waybillDoc' },
      ],
      shipmentCharges: [{ currencyType: 'BILLC', priceCurrency: 'INR', price: 3456.78 }],
    },
  }
}

function tracking(awb: string): FakeAnswer {
  if (awb === '0000000000') return problem(404, 'No shipment with the given tracking number found.')
  if (awb === '2222222222') return { json: { shipments: [{ shipmentTrackingNumber: awb, status: 'Success', events: [] }] } }
  if (awb === '1111111111') {
    return {
      json: {
        shipments: [
          {
            shipmentTrackingNumber: awb,
            status: 'Success',
            events: [
              { date: '2026-12-20', time: '10:15:00', GMTOffset: '+05:30', typeCode: 'PU', description: 'Shipment picked up', serviceArea: [{ code: 'DEL', description: 'New Delhi-IN' }] },
              { date: '2026-12-23', time: '14:02:00', GMTOffset: '+01:00', typeCode: 'OK', description: 'Delivered', serviceArea: [{ code: 'LHR', description: 'London-GB' }] },
            ],
          },
        ],
      },
    }
  }
  return {
    json: {
      shipments: [
        {
          shipmentTrackingNumber: awb,
          status: 'Success',
          estimatedDeliveryDate: '2026-12-29T23:59:00',
          events: [
            { date: '2026-12-22', time: '03:40:00', GMTOffset: '+04:00', typeCode: 'PL', description: 'Processed at Dubai-AE', serviceArea: [{ code: 'DXB', description: 'Dubai-AE' }] },
            { date: '2026-12-21', time: '18:30:00', GMTOffset: '+05:30', typeCode: 'PU', description: '', serviceArea: [] },
            { date: '2026-12-22', time: '09:00:00', typeCode: 'AF' },
          ],
        },
      ],
    },
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  if (keyOf(req) === 'auth-key') return { status: 401, json: { title: 'Unauthorized', status: '401' } }
  const path = req.path.replace(/^\/mydhlapi(\/test)?/, '')
  if (req.method === 'POST' && path === '/rates') return rates(req)
  if (req.method === 'POST' && path === '/shipments') return shipments(req)
  const track = /^\/shipments\/([^/]+)\/tracking$/.exec(path)
  if (req.method === 'GET' && track) return tracking(decodeURIComponent(track[1] ?? ''))
  const pickup = /^\/pickups\/([^/]+)$/.exec(path)
  if (req.method === 'DELETE' && pickup) {
    const ref = decodeURIComponent(pickup[1] ?? '')
    return ref.endsWith('9') ? problem(400, 'Pickup already collected') : { status: 200, text: '' }
  }
  if (req.method === 'GET' && path === '/address-validate') {
    const pin = new URLSearchParams(req.query).get('postalCode') ?? ''
    if (pin === '999999') return problem(400, 'The postal code is invalid')
    return { json: { address: [{ countryCode: 'IN', postalCode: pin, cityName: 'NEW DELHI', serviceArea: { code: 'DEL', description: 'New Delhi-IN' } }] } }
  }
  return { status: 404, json: { title: 'Not found', detail: `fake DHL has no route ${req.method} ${req.path}` } }
}
