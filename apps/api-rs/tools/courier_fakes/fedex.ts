/**
 * Fake FedEx (packages/shipping-fedex, FedEx REST APIs): answers shaped as the wire types in
 * `fedex.ts` (`RateResponse`, `ShipResponse`, `TrackResponse`, `FedexError`) and the OAuth grant.
 * Sandbox and live hosts answer the same. Never a real FedEx; every value here is made up.
 * Something in each request decides the answer, so TS and api-rs get the same one.
 *
 * OAuth (`client_id` in the form body): auth-id -> HTTP 401; down-id -> HTTP 500; notoken-id ->
 * 200 without access_token; anyone else a token `fake-token-<client_id>` for 3599 s. Every other
 * route answers 401 to a bearer token that is not a fake one.
 *
 * Rates (`requestedShipment.recipient.address.postalCode`):
 *   00001  HTTP 400 with errors[] (rejected);  00002 no rateReplyDetails;  00003 HTTP 500
 *   00004  rated in USD only (left out)
 *   anything else: INTERNATIONAL_PRIORITY (FOUR_DAYS, fuel + VAT) and INTERNATIONAL_ECONOMY
 *   (commit minimumTransitTime SIX_DAYS, a discount and an insured-value surcharge)
 *
 * Ship (`recipients[0].contact.personName`, upper-cased):
 *   REFUSE      HTTP 400 errors[];  NOAWB a transaction with no tracking number;  DOWN HTTP 500
 *   URLONLY     no encoded documents, a label URL
 *   PICKUPFAIL  booked; the pickup request then answers HTTP 500 (the booking still stands)
 *   anyone else: tracking 794600000001, label + commercial invoice PDFs, INR charge
 *
 * Track (`trackingInfo[0].trackingNumberInfo.trackingNumber`): 794600000000 -> error result;
 * 794600000009 delivered; anything else in transit, scans out of order, an estimated delivery.
 *
 * Cancel (`trackingNumber`): ending in 9 -> cancelledShipment false with a message; else true.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['apis-sandbox.fedex.com', 'apis.fedex.com']

const PDF = Buffer.from('%PDF-1.4\n% fake\n').toString('base64')

const bodyOf = (req: FakeRequest): Record<string, any> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, any>
  } catch {
    return {}
  }
}

const errors = (status: number, ...messages: string[]): FakeAnswer => ({
  status,
  json: { transactionId: 'fake-txn', errors: messages.map((message, i) => ({ code: `FAKE.ERROR.${i}`, message })) },
})

let lastShipTo = ''

function oauth(req: FakeRequest): FakeAnswer {
  const form = new URLSearchParams(req.body)
  const id = form.get('client_id') ?? ''
  if (id === 'auth-id') return { status: 401, json: { errors: [{ code: 'NOT.AUTHORIZED.ERROR', message: 'The given client credentials were not valid.' }] } }
  if (id === 'down-id') return { status: 500, text: 'upstream down' }
  if (id === 'notoken-id') return { json: { token_type: 'bearer', expires_in: 3599 } }
  return { json: { access_token: `fake-token-${id}`, token_type: 'bearer', expires_in: 3599, scope: 'CXS' } }
}

function rates(req: FakeRequest): FakeAnswer {
  const pin = String(bodyOf(req).requestedShipment?.recipient?.address?.postalCode ?? '')
  if (pin === '00001') return errors(400, 'Recipient postal code is invalid.', 'Please check the city.')
  if (pin === '00002') return { json: { output: {} } }
  if (pin === '00003') return { status: 500, text: '<html>down</html>' }
  if (pin === '00004') {
    return { json: { output: { rateReplyDetails: [{ serviceType: 'INTERNATIONAL_PRIORITY', ratedShipmentDetails: [{ currency: 'USD', totalNetCharge: 51.2 }] }] } } }
  }
  return {
    json: {
      output: {
        rateReplyDetails: [
          {
            serviceType: 'INTERNATIONAL_PRIORITY',
            serviceName: 'FedEx International Priority®',
            ratedShipmentDetails: [
              {
                rateType: 'ACCOUNT',
                currency: 'INR',
                totalNetCharge: 4210.55,
                totalBaseCharge: 3300.1,
                totalVatCharge: 642.29,
                shipmentRateDetail: {
                  totalFreightDiscount: 0,
                  surCharges: [{ type: 'FUEL', amount: 268.16 }, { type: 'PEAK', amount: 0 }],
                  totalBillingWeight: { units: 'KG', value: 1.5 },
                },
              },
            ],
            operationalDetail: { transitTime: 'FOUR_DAYS' },
          },
          {
            serviceType: 'INTERNATIONAL_ECONOMY',
            serviceName: '',
            ratedShipmentDetails: [
              {
                rateType: 'ACCOUNT',
                currency: 'INR',
                totalNetCharge: 3105,
                totalBaseCharge: 3000,
                shipmentRateDetail: {
                  totalFreightDiscount: 150.5,
                  surCharges: [{ type: 'INSURED_VALUE', amount: 75.25 }, { type: 'OTHER', amount: 180.25 }],
                  totalBillingWeight: { units: 'LB', value: 3.3 },
                },
              },
            ],
            commit: { transitDays: { minimumTransitTime: 'SIX_DAYS' } },
          },
        ],
      },
    },
  }
}

function ship(req: FakeRequest): FakeAnswer {
  const who = String(bodyOf(req).requestedShipment?.recipients?.[0]?.contact?.personName ?? '').toUpperCase()
  lastShipTo = who
  if (who === 'REFUSE') return errors(400, 'Commodity harmonized code is required.')
  if (who === 'DOWN') return { status: 500, text: 'upstream down' }
  if (who === 'NOAWB') return { json: { output: { transactionShipments: [{ serviceType: 'INTERNATIONAL_PRIORITY' }] } } }
  const docs =
    who === 'URLONLY'
      ? [{ contentType: 'LABEL', docType: 'PDF', url: 'https://wwwtest.fedex.com/document/v1/cache/fake/label.pdf' }]
      : [{ contentType: 'LABEL', docType: 'PDF', encodedLabel: PDF }]
  return {
    json: {
      transactionId: 'fake-txn',
      output: {
        transactionShipments: [
          {
            serviceType: 'INTERNATIONAL_PRIORITY',
            masterTrackingNumber: '794600000001',
            pieceResponses: [{ trackingNumber: '794600000001', packageDocuments: docs }],
            shipmentDocuments: who === 'URLONLY' ? [] : [{ contentType: 'COMMERCIAL_INVOICE', docType: 'PDF', encodedLabel: PDF }],
            completedShipmentDetail: {
              shipmentRating: { shipmentRateDetails: [{ currency: 'USD', totalNetCharge: 51.2 }, { currency: 'INR', totalNetCharge: 4210.55 }] },
            },
          },
        ],
      },
    },
  }
}

function track(req: FakeRequest): FakeAnswer {
  const tn = String(bodyOf(req).trackingInfo?.[0]?.trackingNumberInfo?.trackingNumber ?? '')
  if (tn === '794600000000') {
    return { json: { output: { completeTrackResults: [{ trackingNumber: tn, trackResults: [{ error: { code: 'TRACKING.TRACKINGNUMBER.NOTFOUND', message: 'Tracking number cannot be found.' } }] }] } } }
  }
  const delivered = tn === '794600000009'
  return {
    json: {
      output: {
        completeTrackResults: [
          {
            trackingNumber: tn,
            trackResults: [
              {
                latestStatusDetail: delivered ? { code: 'DL', derivedCode: 'DL', description: 'Delivered' } : { code: 'IT', derivedCode: 'IT', description: 'In transit' },
                dateAndTimes: [
                  { type: 'ACTUAL_PICKUP', dateTime: '2026-12-21T17:00:00+05:30' },
                  { type: 'ESTIMATED_DELIVERY', dateTime: '2026-12-28T18:00:00+00:00' },
                ],
                scanEvents: [
                  { date: '2026-12-22T08:10:00+04:00', eventType: 'AR', derivedStatusCode: 'IT', eventDescription: 'At local FedEx facility', scanLocation: { city: 'DUBAI', countryCode: 'AE' } },
                  { date: '2026-12-21T17:00:00+05:30', eventType: 'PU', derivedStatusCode: 'PU', eventDescription: 'Picked up', scanLocation: { city: 'NEW DELHI', countryCode: 'IN' } },
                  ...(delivered ? [{ date: '2026-12-24T11:30:00Z', eventType: 'DL', derivedStatusCode: 'DL', eventDescription: 'Delivered', scanLocation: { countryCode: 'GB' } }] : []),
                  { date: '2026-12-21T12:00:00+05:30', eventType: 'OC', eventDescription: '', scanLocation: {} },
                ],
              },
            ],
          },
        ],
      },
    },
  }
}

function cancel(req: FakeRequest): FakeAnswer {
  const tn = String(bodyOf(req).trackingNumber ?? '')
  if (tn.endsWith('9')) return { json: { output: { cancelledShipment: false, message: 'Shipment already picked up.' } } }
  return { json: { transactionId: 'fake-txn', output: { cancelledShipment: true, successMessage: 'Success' } } }
}

export function handle(req: FakeRequest): FakeAnswer {
  const route = `${req.method} ${req.path}`
  if (route === 'POST /oauth/token') return oauth(req)
  const auth = req.headers.authorization ?? ''
  if (!auth.startsWith('Bearer fake-token-')) return { status: 401, json: { errors: [{ code: 'NOT.AUTHORIZED.ERROR', message: 'Bearer token invalid.' }] } }
  switch (route) {
    case 'POST /rate/v1/rates/quotes':
      return rates(req)
    case 'POST /ship/v1/shipments':
      return ship(req)
    case 'POST /pickup/v1/pickups':
      if (lastShipTo === 'PICKUPFAIL') return { status: 500, text: 'upstream down' }
      return { json: { transactionId: 'fake-txn', output: { pickupConfirmationCode: 'FAKE1', location: 'DELA' } } }
    case 'POST /track/v1/trackingnumbers':
      return track(req)
    case 'PUT /ship/v1/shipments/cancel':
      return cancel(req)
    default:
      return errors(404, `fake FedEx has no route ${route}`)
  }
}

export function reset(): void {
  lastShipTo = ''
}
