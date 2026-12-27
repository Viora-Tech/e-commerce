/**
 * Fake ShipGlobal vendor API (packages/shipping-shipglobal): every call a POST with HTTP Basic
 * auth, answers shaped as its `answers.ts` types. What is asked about decides the answer, so TS and
 * api-rs always get the same one. Test store config (made up): username `sg-fake-user`, password
 * `sg-fake-pass`, originPincode `131028`, originCity `Sonipat`, service `ShipGlobal Direct`.
 *
 * Login: a username starting `bad` answers HTTP 401 `{ success: false, error_code: "EA_401" }`
 *   on every call; `blocked` answers HTTP 403 with an HTML page (a firewall, not a login answer).
 *
 * Rates (`/apiv1/rates/calculate`), by `postcode`:
 *   any other   four services (Direct, First Class, UPS, Fedex) in INR, billed weight in GM
 *   99001  HTTP 500           99002  HTTP 200 `{ success: false, error }` (a refusal)
 *   99003  priced in USD (no rates)                99004  a non-JSON 200 body
 *   99005  billed in KG, one service with no subtotal_fee (logistic_fee is the price), one with
 *          no title, one with a transit time with no number
 *   99006  HTTP 429                                 99007  two services (Direct, First Class)
 *
 * Tracking (`/apiv1/tools/tracking`), by `tracking`:
 *   any other      created, picked up and out for delivery, out of order, plus one unreadable time
 *   SGDELIVERED*   delivered (SGE_304)        SGCANCELLED*  awbInfo status "Cancelled"
 *   SGCREATED*     only SGE_001 (an unpaid or unknown order)   SGPAID*  SGE_001 then SGE_002
 *   SGNONE*        HTTP 200 `{ success: false, error: "Tracking number not found" }`
 *   SGGONE*        HTTP 200 `{ success: false, msg: "Order is cancelled" }`
 *   SGDOWN*        HTTP 500
 *
 * Label (`/apiv1/order/getLabel`): the PDF as base64 under `label`; SGNOLABEL* answers no label;
 *   SGBROKE* `{ success: false, error: "Insufficient wallet balance" }`.
 * Cancel (`/apiv1/order/cancelRefundOrder`): SGNOCANCEL* `{ success: false, msg }`; else success.
 * Order add (`/apiv1/order/add`): success with `data.tracking` SG32607086295274 (TS books with it;
 *   api-rs hands the booking back before sending).
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['app.shipglobal.in']

const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
const PDF_BASE64 = Buffer.from(PDF).toString('base64')

function body(req: FakeRequest): Record<string, unknown> {
  try {
    const parsed = JSON.parse(req.body || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function username(req: FakeRequest): string {
  const auth = req.headers.authorization ?? req.headers.Authorization ?? ''
  const m = /^Basic\s+(.+)$/i.exec(auth)
  if (!m?.[1]) return ''
  return Buffer.from(m[1], 'base64').toString('utf8').split(':')[0] ?? ''
}

const SERVICES = [
  { title: 'ShipGlobal Direct', notes: 'Economy', transit_time: '10-15 Days', price: { logistic_fee: 1890.5 }, subtotal_fee: 2230.79 },
  { title: 'ShipGlobal First Class', transit_time: '7-10 Days', price: { logistic_fee: 2410 }, subtotal_fee: 2843.8 },
  { title: 'UPS', transit_time: '4 - 7 Days', price: { logistic_fee: 3999.99 }, subtotal_fee: 4719.99 },
  { title: 'Fedex', transit_time: '5 Days', price: { logistic_fee: 4120 }, subtotal_fee: 4120 },
]

function rates(b: Record<string, unknown>): FakeAnswer {
  const postcode = str(b.postcode)
  if (postcode === '99001') return { status: 500, text: 'upstream down' }
  if (postcode === '99002') return { json: { success: false, error: 'Postcode 99002 is not serviceable', error_code: 'EA_422' } }
  if (postcode === '99003') return { json: { success: true, billed_weight: 500, billed_weight_unit: 'GM', currency: 'USD', services: SERVICES } }
  if (postcode === '99004') return { text: '<html>maintenance</html>' }
  if (postcode === '99006') return { status: 429, json: { success: false, msg: 'Too many requests' } }
  if (postcode === '99007') return { json: { success: true, billed_weight: 1500, billed_weight_unit: 'GM', currency: 'INR', services: SERVICES.slice(0, 2) } }
  if (postcode === '99005')
    return {
      json: {
        success: true,
        billed_weight: 1.25,
        billed_weight_unit: 'kg',
        currency: 'INR',
        services: [
          { title: ' UPS Promotional ', transit_time: 'Express', price: { logistic_fee: 2999.5 } },
          { title: '', subtotal_fee: 100 },
          { title: 'DHL Express', transit_time: '3-5 Days', price: {}, subtotal_fee: 5100.25 },
        ],
      },
    }
  const grams = Math.round(Number(str(b.package_weight)) * 1000) || 500
  return { json: { success: true, billed_weight: grams, billed_weight_unit: 'GM', currency: 'INR', services: SERVICES } }
}

const event = (at: string, code: string, comment: string, location = 'New Delhi') => ({
  awb_history_datetime: at,
  awb_history_location: location,
  awb_history_comment: comment,
  awb_event_code: code,
})

function tracking(b: Record<string, unknown>): FakeAnswer {
  const number = str(b.tracking)
  if (number.startsWith('SGDOWN')) return { status: 500, text: 'tracking down' }
  if (number.startsWith('SGNONE')) return { json: { success: false, error: 'Tracking number not found' } }
  if (number.startsWith('SGGONE')) return { json: { success: false, msg: 'Order is cancelled' } }
  const info = { awb: number, status: 'In Transit' }
  if (number.startsWith('SGCANCELLED')) return { json: { success: true, data: { awbInfo: { awb: number, status: 'Cancelled' }, awbEvents: [] } } }
  if (number.startsWith('SGCREATED'))
    return { json: { success: true, data: { awbInfo: { ...info, status: 'Created' }, awbEvents: [event('2026-12-20 18:02:11', 'SGE_001', 'Order created')] } } }
  if (number.startsWith('SGPAID'))
    return {
      json: {
        success: true,
        data: { awbInfo: { ...info, status: 'Label generated' }, awbEvents: [event('2026-12-20 18:02:11', 'SGE_001', 'Order created'), event('2026-12-20 18:05', 'SGE_002', 'Label generated')] },
      },
    }
  if (number.startsWith('SGDELIVERED'))
    return {
      json: {
        success: true,
        data: {
          awbInfo: { ...info, status: 'Delivered' },
          awbEvents: [event('2026-12-21 10:00:00', 'SGE_104', 'Picked up', ' Sonipat '), event('2026-12-26 14:30:00', 'sge_304', 'Delivered', 'New York')],
        },
      },
    }
  return {
    json: {
      success: true,
      data: {
        awbInfo: info,
        awbEvents: [
          event('2026-12-24 09:15:00', 'SGE_303', 'Out for delivery', 'London'),
          event('2026-12-20 18:02:11', 'SGE_001', '', ''),
          event('2026-12-21 10:00', 'SGE_104', 'Picked up', 'Sonipat'),
          event('24/12/2026 10:00', 'SGE_401', 'Bad time'),
        ],
      },
    },
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  const user = username(req)
  if (user.startsWith('bad')) return { status: 401, json: { success: false, error: 'Invalid credentials', error_code: 'EA_401' } }
  if (user.startsWith('blocked')) return { status: 403, text: '<html><body>Request blocked</body></html>' }
  if (req.method !== 'POST') return { status: 405, json: { success: false, error: 'Method not allowed' } }
  const b = body(req)
  const number = str(b.tracking)
  switch (req.path) {
    case '/apiv1/rates/calculate':
      return rates(b)
    case '/apiv1/tools/tracking':
      return tracking(b)
    case '/apiv1/order/getLabel':
      if (number.startsWith('SGNOLABEL')) return { json: { success: true, tracking: number, label: '' } }
      if (number.startsWith('SGBROKE')) return { json: { success: false, error: 'Insufficient wallet balance' } }
      return { json: { success: true, tracking: number, label: PDF_BASE64 } }
    case '/apiv1/order/cancelRefundOrder':
      if (number.startsWith('SGNOCANCEL')) return { json: { success: false, msg: 'Order already shipped, cannot cancel' } }
      return { json: { success: true, msg: 'Order Cancelled and refund initiated' } }
    case '/apiv1/order/add':
      return { json: { success: true, msg: 'Order added', data: { tracking: 'SG32607086295274', order_reference: str(b.order_reference) } } }
    default:
      return { status: 404, json: { success: false, error: `fake shipglobal: no route ${req.path}` } }
  }
}
