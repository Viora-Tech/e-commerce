/**
 * Fake Shipway (packages/shipping-shipway): answers shaped as its wire types in `mapping.ts`
 * (`RatesResponse`, `CarriersResponse`, `ServiceableResponse`, `OrderResponse`, `ReturnResponse`,
 * `CancelResponse`, `PickupResponse`, `TrackingRow`) and its tests. Never a real Shipway (it has
 * no test mode). Something in each request decides the answer, so TS and api-rs get the same one.
 *
 * Whole account (the Basic-auth email's local part):
 *   auth@...        HTTP 401 on every route (verifyCredentials' "rejected the email" branch)
 *   down@...        HTTP 500 on getcarrier and Getreturnreasons
 *   noreasons@...   Getreturnreasons lists none (createReturnPickup refuses)
 *
 * Rate card (`toPincode`) and PIN lookups (`pincode`, also the origin for verifyCredentials):
 *   400001  rate card refuses a decimal weight ({ success: false }), takes whole kilograms
 *   400002  rate card HTTP 400 on a decimal weight, takes whole kilograms
 *   400003  empty rate card / "No Carrier found" sentence (not serviceable)
 *   400004  HTTP 500;  400005 HTTP 401;  400006 prepaid carriers only (pincodeserviceable)
 *   400007  HTTP 400 with a reason on every weight
 *   anything else: two priced carriers (+ COD fee on a COD ask) and one free (left out)
 *
 * Booking (`v2orders`, by the shopper's first name, `shipping_firstname`, upper-cased):
 *   TAKEN      the first order id is "created already"; a suffixed one (`2471-1`) books
 *   UPDATED    the first order id is only "updated" with no AWB; a suffixed one books
 *   ALLTAKEN   every order id is "created already"
 *   NOAWB      saved, awb_response { success: false, message: 'Insufficient wallet balance' }
 *   NOAWBERR   saved, awb_response { error: ['Pincode not serviceable'] }
 *   NOCOURIER  saved with no awb_response at all
 *   BADWH      { success: false, message: 'warehouse_id not exists., ...' }
 *   HTTPLABEL  booked with an http:// label link (left out of the result)
 *   DOWN / AUTH / REFUSE   HTTP 500 / 401 / 400 with a reason
 *   anyone else: booked, AWB `SW<order id digits>`, the asked carrier (or 7377), an https label
 *
 * Tracking (`awb_numbers`, each AWB by its prefix; the first AWB decides an HTTP failure):
 *   SW-TRANSIT-*    INT, two scans (India time, no zone), newest last after sorting
 *   SW-DELIVERED-*  DEL;  SW-RTO-* RTO;  SW-UNKNOWN-* an unknown code, the newest scan decides
 *   SW-ZONED-*      scan times that name their zone
 *   SW-NONE-*       { awb, error: 'AWB not found' }
 *   SW-NOCARRIER-*  no shipment_details (a pickup cannot find it)
 *   SW-C9-*         carrier 9 (others carrier 7) for pickups; order id `ORD-<awb>`
 *   SW-DOWN-* / SW-AUTH-* / SW-REFUSE-*   HTTP 500 / 401 / 400 with a reason
 *
 * Cancel (`awb_number[0]`): SW-NOCANCEL-* refused with Shipway's message; SW-DOWN/AUTH/REFUSE-*
 * as above; any other AWB cancelled. `Cancelorders` always answers [].
 *
 * GET Orders (`orderid`): contains COD, or a number ending in 7 -> "COD"; contains NONE, or a
 * number ending in 0 -> "No order found"; contains DOWN -> HTTP 500; else "Pre Paid".
 *
 * Pickup (`createpickup`, by `order_ids[0]`): contains PKREFUSE -> refused ('Order Ids may be
 * not found'); PKAUTO -> Shipway's "didn't Create Pickup ... contact administrator" (assigned
 * by Shipway); PKNOID -> success without a pickup id; PKDOWN -> HTTP 500; else
 * `PK-<carrier>-<payment>`. `Createmanifest` always answers a manifest id.
 *
 * Returns (`Createreturns`, by `order_id`, our return reference): RET-NOAWB-* RMA without an AWB;
 * RET-FAIL-* no RMA and a message; RET-DOWN-* HTTP 500; else an RMA and a reverse AWB.
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['app.shipway.com']

const accountOf = (req: FakeRequest): string => {
  const auth = req.headers.authorization ?? ''
  const token = auth.startsWith('Basic ') ? auth.slice(6) : ''
  const decoded = Buffer.from(token, 'base64').toString('utf8')
  return (decoded.split(':')[0] ?? '').split('@')[0]?.toLowerCase() ?? ''
}

const params = (req: FakeRequest) => new URLSearchParams(req.query)
const bodyOf = (req: FakeRequest): Record<string, unknown> => {
  try {
    return JSON.parse(req.body || '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}

const down = (): FakeAnswer => ({ status: 500, text: 'upstream down' })
const unauthorized = (): FakeAnswer => ({ status: 401, json: { message: 'Invalid credentials' } })

function rateCard(req: FakeRequest): FakeAnswer {
  const q = params(req)
  const to = q.get('toPincode') ?? ''
  const weight = q.get('weight') ?? ''
  const whole = /^\d+$/.test(weight)
  const cod = q.get('paymentType') === 'cod'
  if (to === '400004') return down()
  if (to === '400005') return unauthorized()
  if (to === '400007') return { status: 400, json: { success: false, message: 'Route not served' } }
  if (to === '400003') return { json: { success: 'success' } }
  if (to === '400001' && !whole) return { json: { success: false, message: 'Weight must be an integer' } }
  if (to === '400002' && !whole) return { status: 400, json: { message: 'Invalid weight' } }
  return {
    json: {
      success: 'success',
      rate_card: [
        {
          carrier_id: 7377,
          courier_name: 'Shipway Bluedart Express (0.5kg)',
          delivery_charge: 50,
          rto_charge: 50,
          ...(cod ? { cod_charges: '35.4' } : {}),
          charged_weight: 1,
          zone: 1,
        },
        { carrier_id: '19339', courier_name: 'Shipway Delhivery (0.5kg)', delivery_charge: '0' },
        {
          carrier_id: 8811,
          courier_name: 'Xpressbees Surface',
          delivery_charge: '42.5',
          ...(cod ? { cod_charges: 30 } : {}),
          charged_weight: '0.5',
        },
      ],
    },
  }
}

function serviceable(req: FakeRequest): FakeAnswer {
  const pin = params(req).get('pincode') ?? ''
  if (pin === '400004') return down()
  if (pin === '400005') return unauthorized()
  if (pin === '400003') return { json: { success: 1, message: 'No Carrier found for pincode serviceability' } }
  const rows = [
    { carrier_id: '7377', name: 'Bluedart Express', payment_type: 'P' },
    { carrier_id: '8811', name: 'Xpressbees', payment_type: 'P' },
  ]
  if (pin !== '400006') rows.push({ carrier_id: '7377', name: 'Bluedart Express', payment_type: 'C' })
  return { json: { success: 1, message: rows } }
}

function carriers(): FakeAnswer {
  return {
    json: {
      message: [
        { id: '7377', name: 'Bluedart', carrier_title: 'Shipway Bluedart Express', aggregator_carrier: true },
        { id: 7442, name: 'Delhivery', carrier_title: 'Waimers Delhivery Surface', aggregator_carrier: false },
        { id: '9001', name: ' Ekart ', carrier_title: '  ', aggregator_carrier: false },
        { id: '', name: 'Nameless', aggregator_carrier: false },
      ],
    },
  }
}

function booking(req: FakeRequest): FakeAnswer {
  const body = bodyOf(req)
  const who = String(body.shipping_firstname ?? '').toUpperCase()
  const orderId = String(body.order_id ?? '')
  const suffixed = orderId.includes('-')
  if (who === 'DOWN') return down()
  if (who === 'AUTH') return unauthorized()
  if (who === 'REFUSE') return { status: 400, json: { success: false, message: 'Invalid order data: billing_phone' } }
  if (who === 'ALLTAKEN' || (who === 'TAKEN' && !suffixed)) {
    return { json: { success: false, message: 'Order has been created already.' } }
  }
  if (who === 'UPDATED' && !suffixed) {
    return {
      json: {
        success: true,
        message: 'Order has been updated successfully.',
        awb_response: { success: false, error: ['Delhivery (carrier_id 7442) '] },
      },
    }
  }
  if (who === 'NOAWB') {
    return {
      json: {
        success: true,
        message: 'Order has been added successfully.',
        awb_response: { success: false, message: 'Insufficient wallet balance' },
      },
    }
  }
  if (who === 'NOAWBERR') {
    return {
      json: {
        success: true,
        message: 'Order has been added successfully.',
        awb_response: { success: false, error: ['Pincode not serviceable'] },
      },
    }
  }
  if (who === 'NOCOURIER') return { json: { success: true, message: 'Order has been added successfully.' } }
  if (who === 'BADWH') {
    return { json: { success: false, message: 'warehouse_id not exists., return_warehouse_id not exists.' } }
  }
  const awb = `SW${orderId.replace(/\D/g, '') || '0'}`
  const carrier = body.carrier_id === '' || body.carrier_id === undefined ? 7377 : body.carrier_id
  return {
    status: 201,
    json: {
      success: true,
      message: 'Order has been added successfully.',
      awb_response: {
        success: true,
        message: 'AWB No. assigned Successfully',
        AWB: awb,
        carrier_id: carrier,
        shipping_url: `${who === 'HTTPLABEL' ? 'http' : 'https'}://app.shipway.com/label/${awb}.pdf`,
      },
    },
  }
}

const scan = (status: string, location: string, timestamp: string, remarks?: string) => ({
  status,
  location,
  timestamp,
  ...(remarks ? { remarks } : {}),
})

function trackingRow(awb: string, history: boolean) {
  if (awb.startsWith('SW-NONE')) return { awb, error: 'AWB not found' }
  const details = (status: string, scans: ReturnType<typeof scan>[]) => ({
    shipment_status: status,
    ...(awb.startsWith('SW-NOCARRIER')
      ? {}
      : {
          shipment_details: [
            {
              courier_id: awb.startsWith('SW-C9') ? '9' : '7',
              courier_name: 'Bluedart',
              order_id: `ORD-${awb}`,
              current_status: status,
            },
          ],
        }),
    track_url: `https://storename.shipway.com/t/${awb}`,
    ...(history ? { tracking_history: scans } : {}),
  })
  if (awb.startsWith('SW-DELIVERED')) {
    return {
      awb,
      tracking_details: details('DEL', [
        scan('Delivered', ' Delhi Okhla ', '2026-12-24 14:05:00', 'Delivered to consignee'),
        scan('Out for delivery', 'Delhi Okhla', '2026-12-24 08:00:00'),
      ]),
    }
  }
  if (awb.startsWith('SW-RTO')) {
    return { awb, tracking_details: details('RTO', [scan('RTO Initiated', 'Delhi Hub', '24-12-2026 09:00')]) }
  }
  if (awb.startsWith('SW-UNKNOWN')) {
    return {
      awb,
      tracking_details: details('XYZ', [
        scan('Shipment Booked', 'Sonipat', '2026-12-17 18:00:00'),
        scan('Out for delivery', '', '2026-12-18 09:00:00', '  '),
      ]),
    }
  }
  if (awb.startsWith('SW-ZONED')) {
    return {
      awb,
      tracking_details: details('INT', [
        scan('Shipment picked up', 'Sonipat', '2026-12-23T08:00:00+05:30'),
        scan('Bag received', 'Delhi Hub', '2026-12-23T04:30:00Z'),
      ]),
    }
  }
  return {
    awb: /^\d+$/.test(awb) ? Number(awb) : awb,
    tracking_details: details('INT', [
      scan('In Transit', 'Delhi Hub', '2026-12-18 10:00:00'),
      scan('Shipment Booked', 'Sonipat', '2026-12-17 18:00:00', 'Manifested'),
      scan('No time', 'Nowhere', 'not a date'),
    ]),
  }
}

function tracking(req: FakeRequest): FakeAnswer {
  const q = params(req)
  const awbs = (q.get('awb_numbers') ?? '').split(',')
  const first = awbs[0] ?? ''
  if (first.startsWith('SW-DOWN')) return down()
  if (first.startsWith('SW-AUTH')) return unauthorized()
  if (first.startsWith('SW-REFUSE')) return { status: 400, json: { message: 'Invalid AWB numbers' } }
  const rows = awbs.filter(Boolean).map((a) => trackingRow(a, q.get('tracking_history') === '1'))
  // One AWB comes back as a bare row, as Shipway does for a single number.
  return { json: rows.length === 1 ? rows[0] : rows }
}

function cancel(req: FakeRequest): FakeAnswer {
  const awb = String((bodyOf(req).awb_number as unknown[] | undefined)?.[0] ?? '')
  if (awb.startsWith('SW-DOWN')) return down()
  if (awb.startsWith('SW-AUTH')) return unauthorized()
  if (awb.startsWith('SW-REFUSE')) return { status: 400, json: { message: 'awb_number is required' } }
  if (awb.startsWith('SW-NOCANCEL')) {
    return {
      json: {
        success: false,
        error: true,
        message: 'Please select processing, manifested orders to unassign them.',
        shipment_failed_tracking_numbers: awb,
      },
    }
  }
  return { json: { success: true, error: false, message: 'Cancelled', shipment_success_tracking_numbers: awb } }
}

function orders(req: FakeRequest): FakeAnswer {
  const id = params(req).get('orderid') ?? ''
  if (id.includes('DOWN')) return down()
  if (id.includes('NONE') || /^\d*0$/.test(id)) return { json: { message: 'No order found' } }
  const cod = id.includes('COD') || /^\d*7$/.test(id)
  return { json: { success: 1, message: [{ order_id: id, payment_method: cod ? 'COD' : 'Pre Paid' }] } }
}

function pickup(req: FakeRequest): FakeAnswer {
  const body = bodyOf(req)
  const first = String((body.order_ids as unknown[] | undefined)?.[0] ?? '')
  if (first.includes('PKDOWN')) return down()
  if (first.includes('PKREFUSE')) return { json: { success: '', error: 1, message: 'Order Ids may be not found' } }
  if (first.includes('PKAUTO')) {
    return {
      json: {
        success: '',
        error: 1,
        message: "Shipway didn't Create Pickup for requested carrier, please contact administrator.",
      },
    }
  }
  if (first.includes('PKNOID')) return { json: { success: 1, error: 0, message: 'Pickup requested' } }
  return { json: { success: 1, error: 0, pickup_id: `PK-${String(body.carrier_id)}-${String(body.payment_type)}` } }
}

function returns(req: FakeRequest): FakeAnswer {
  const ref = String(bodyOf(req).order_id ?? '')
  if (ref.startsWith('RET-DOWN')) return down()
  if (ref.startsWith('RET-FAIL')) return { json: { success: 0, message: 'return_reason_id is invalid' } }
  const rma = `70694.${ref}-R`
  if (ref.startsWith('RET-NOAWB')) {
    return { json: { success: 1, create_return_response: { success: 1, rma_no: rma }, awb_response: { success: 0, message: 'Reverse auto-assignment is off' } } }
  }
  return {
    status: 201,
    json: {
      success: 1,
      create_return_response: { success: 1, rma_no: rma },
      awb_response: { success: 1, AWB: 241404214500006 },
    },
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  const account = accountOf(req)
  if (account === 'auth') return unauthorized()
  const route = `${req.method} ${req.path}`
  switch (route) {
    case 'GET /api/getshipwaycarrierrates':
      return rateCard(req)
    case 'GET /api/pincodeserviceable':
      return serviceable(req)
    case 'GET /api/getcarrier':
      return account === 'down' ? down() : carriers()
    case 'POST /api/v2orders':
      return booking(req)
    case 'GET /api/tracking':
      return tracking(req)
    case 'POST /api/Cancel/':
      return cancel(req)
    case 'POST /api/Cancelorders/':
      return { json: [] }
    case 'POST /api/Createmanifest/':
      return { json: { status: true, 'manifest ids': '685798' } }
    case 'GET /api/getorders':
      return orders(req)
    case 'POST /api/createpickup/':
      return pickup(req)
    case 'GET /api/Getreturnreasons':
      if (account === 'down') return down()
      return {
        json: {
          success: 1,
          message:
            account === 'noreasons'
              ? []
              : [
                  { id: '17053', reason: 'Received wrong item' },
                  { id: '29496', reason: 'Others' },
                ],
        },
      }
    case 'POST /api/Createreturns':
      return returns(req)
    default:
      return { status: 404, json: { message: `fake shipway: no route ${route}` } }
  }
}
