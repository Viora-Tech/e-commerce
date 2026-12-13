/**
 * #2580 (13 Dec 2026): Amazon Shipping Surface (code 8001, ₹50.41) was refused with "AWB
 * allocation failed for all shipments" while the RapidShyp wallet had ₹7.33, staff were told
 * "courier 8001" and to pick another courier; after a recharge, Print label found the shipment
 * but Label PDF gave no https link, and we had not kept what it said.
 */
import { CourierError, describeCourierFailureForStaff } from '@commerce/shipping'
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { readLabel } from '../src/label'
import { LABEL_RETRY_WAITS_MS, RapidshypProvider } from '../src/rapidshyp'
import { rupees, walletAdvice, walletBalanceIn } from '../src/wallet'

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>

function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: URL; body: Record<string, unknown> }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : {} })
    const route = Object.entries(routes).find(([path]) => url.pathname.startsWith(path))?.[1]
    if (!route) return new Response('not found', { status: 404 })
    return route(url, init)
  }
  const paths = () => calls.map((c) => c.url.pathname.split('/').pop())
  return { impl, calls, paths }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const config = {
  apiKey: 'rs-test-key',
  storeName: 'DEFAULT',
  pickupAddressName: 'Waimers Sonipat',
  originPincode: '131028',
}

const ALLOCATION_FAILED = 'AWB allocation failed for all shipments'
const amazon = {
  courier_code: '8001',
  courier_name: 'Amazon Shipping Surface',
  parent_courier_name: 'Amazon Shipping',
  total_freight: 50.41,
}

/** create_order with a shipment id, assign_awb answering `assign`, cancel_order fine. */
const refusedRoutes = (assign: Route, extra: Record<string, Route> = {}) => ({
  '/rapidshyp/apis/v1/create_order': () =>
    json({ status: 'SUCCESS', order_id: '2580-1', shipment: [{ shipmentId: 'S-2580' }] }),
  '/rapidshyp/apis/v1/assign_awb': assign,
  '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
  ...extra,
})

const booking2580 = { ...sampleShipment, orderNumber: 2580, shipmentNumber: 2, serviceId: '8001' }

const failure = (p: RapidshypProvider, input = booking2580) =>
  p.createShipment(input).catch((e: unknown) => e as CourierError)

describe('wallet advice from a RapidShyp remark', () => {
  it('formats rupees without a trailing .00', () => {
    expect(rupees(5041)).toBe('₹50.41')
    expect(rupees(50000)).toBe('₹500')
  })

  it('reads a balance quoted in the remark', () => {
    expect(walletBalanceIn('Insufficient wallet balance. Available balance: Rs. 7.33')).toBe(733)
    expect(walletBalanceIn('Wallet balance is ₹12')).toBe(1200)
    expect(walletBalanceIn('Insufficient balance')).toBeUndefined()
  })

  it('says how much the wallet has and how much the shipment needs', () => {
    expect(walletAdvice('Insufficient wallet balance, balance Rs 7.33', 5041)).toBe(
      'RapidShyp wallet has ₹7.33, this shipment needs about ₹50.41. Recharge the wallet in RapidShyp, then book again.',
    )
    expect(walletAdvice('Low balance, please recharge', 5041)).toBe(
      'RapidShyp wallet is too low: this shipment needs about ₹50.41. Recharge the wallet in RapidShyp, then book again.',
    )
    expect(walletAdvice('Insufficient balance', undefined)).toContain('Recharge the wallet')
  })

  it('treats "AWB allocation failed" as a likely empty wallet, and other remarks as nothing', () => {
    expect(walletAdvice(ALLOCATION_FAILED, 5041)).toBe(
      'RapidShyp says this when its wallet is too low (this shipment needs about ₹50.41). Check the wallet in RapidShyp and recharge it, then book again. If the wallet has enough, pick another courier.',
    )
    expect(walletAdvice('Pincode not serviceable', 5041)).toBeNull()
    expect(walletAdvice(undefined, 5041)).toBeNull()
  })
})

describe('a refused booking names the courier and the wallet', () => {
  it('#2580: no name or price passed, both looked up from serviceability', async () => {
    const f = fakeFetch(
      refusedRoutes(() => json({ status: 'FAILED', remarks: ALLOCATION_FAILED }), {
        '/rapidshyp/apis/v1/serviceabilty_check': () =>
          json({ status: true, serviceable_courier_list: [amazon] }),
      }),
    )
    const err = await failure(new RapidshypProvider({ ...config, fetchImpl: f.impl }))
    expect(err).toBeInstanceOf(CourierError)
    expect(err.kind).toBe('rejected')
    expect(err.message).toBe(
      `RapidShyp would not book Amazon Shipping Surface. We cancelled order 2580-1 on RapidShyp, so nothing is left there. RapidShyp says this when its wallet is too low (this shipment needs about ₹50.41). Check the wallet in RapidShyp and recharge it, then book again. If the wallet has enough, pick another courier. (${ALLOCATION_FAILED})`,
    )
    expect(err.message).not.toMatch(/courier 8001/)
    expect(describeCourierFailureForStaff(err)).toBe(err.message)
    // The lookup asks the parcel's own route.
    const asked = f.calls.find((c) => c.url.pathname.endsWith('/serviceabilty_check'))
    expect(asked?.body).toMatchObject({
      Pickup_pincode: '131028',
      Delivery_pincode: '560001',
      cod: false,
      weight: 0.5,
    })
  })

  it('a wallet remark with the balance: the exact recharge message, no lookup when price and name came', async () => {
    const remark = 'Insufficient wallet balance. Available balance: Rs. 7.33'
    const f = fakeFetch(refusedRoutes(() => json({ status: false, remarks: remark }, 400)))
    const err = await failure(new RapidshypProvider({ ...config, fetchImpl: f.impl }), {
      ...booking2580,
      serviceLabel: 'Amazon Shipping Surface (RapidShyp)',
      quotedPricePaise: 5041,
    })
    expect(err.message).toContain(
      'RapidShyp would not book Amazon Shipping Surface. We cancelled order 2580-1 on RapidShyp',
    )
    expect(err.message).toContain(
      'RapidShyp wallet has ₹7.33, this shipment needs about ₹50.41. Recharge the wallet in RapidShyp, then book again.',
    )
    expect(f.paths()).not.toContain('serviceabilty_check')
  })

  it('a non-wallet refusal looks up only the missing name, and keeps the old advice', async () => {
    const f = fakeFetch(
      refusedRoutes(() => json({ status: 'FAILED', remarks: 'Courier not available' }), {
        '/rapidshyp/apis/v1/serviceabilty_check': () =>
          json({ status: true, serviceable_courier_list: [amazon] }),
      }),
    )
    const err = await failure(new RapidshypProvider({ ...config, fetchImpl: f.impl }))
    expect(err.message).toMatch(/^RapidShyp would not book Amazon Shipping Surface\. /)
    expect(err.message).toContain('Pick another courier and book again. (Courier not available)')
    expect(err.message).not.toContain('wallet')
  })

  it('never says "courier 8001" even when the lookup fails', async () => {
    const f = fakeFetch(refusedRoutes(() => json({ status: 'FAILED', remarks: ALLOCATION_FAILED })))
    const err = await failure(new RapidshypProvider({ ...config, fetchImpl: f.impl }))
    expect(err.message).toContain('the courier you picked (RapidShyp code 8001)')
    expect(err.message).toContain('Check the wallet in RapidShyp')
    expect(err.message).not.toMatch(/courier 8001/)
  })

  it('no courier picked (wrapper): an allocation failure points at the wallet too', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({
          status: 'SUCCESS',
          orderCreated: true,
          orderId: '2580',
          remarks: 'Order created',
          shipment: [{ shipmentId: 'S-W', awbGenerated: false }],
        }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ status: 'FAILED', remarks: ALLOCATION_FAILED }),
    })
    const err = await failure(new RapidshypProvider({ ...config, fetchImpl: f.impl }), {
      ...sampleShipment,
      orderNumber: 2580,
      quotedPricePaise: 5041,
    })
    expect(err.message).toBe(
      `RapidShyp created shipment S-W but could not assign a courier. RapidShyp says this when its wallet is too low (this shipment needs about ₹50.41). Check the wallet in RapidShyp and recharge it, then book again. If the wallet has enough, pick another courier. (${ALLOCATION_FAILED})`,
    )
  })
})

describe('readLabel', () => {
  const pdfB64 = btoa('%PDF-1.4 test')

  it('takes the documented labelURL, and the other spellings, http or https', () => {
    expect(
      readLabel({ status: true, labelData: [{ shipmentId: '1', labelURL: 'https://s3/l.pdf' }] })
        .url,
    ).toBe('https://s3/l.pdf')
    expect(readLabel({ labelData: [{ label_url: 'http://s3/l.pdf' }] }).url).toBe('http://s3/l.pdf')
    expect(readLabel({ labelData: { labelUrl: 'https://s3/o.pdf' } }).url).toBe('https://s3/o.pdf')
    expect(readLabel({ status: true, labelURL: 'https://s3/top.pdf' }).url).toBe(
      'https://s3/top.pdf',
    )
    expect(readLabel({ data: [{ url: 'https://s3/d.pdf' }] }).url).toBe('https://s3/d.pdf')
  })

  it('takes a PDF sent inline as base64', () => {
    const read = readLabel({ labelData: [{ shipmentId: '1', label: pdfB64 }] })
    expect(new TextDecoder().decode(read.pdf)).toBe('%PDF-1.4 test')
    expect(readLabel({ labelData: `data:application/pdf;base64,${pdfB64}` }).pdf).toBeDefined()
  })

  it('with no label, says what came back, links hidden', () => {
    const read = readLabel({
      status: true,
      remarks: 'Label(s) generated successfully.',
      labelData: [
        {
          shipmentId: '52612249712',
          labelURL: '',
          labelRemarks: 'Label generation in progress for Amazon Shipping',
        },
      ],
    })
    expect(read.url).toBeUndefined()
    expect(read.said).toBe(
      'status true, "Label(s) generated successfully.", labelData: fields shipmentId, labelURL, labelRemarks labelURL "" "Label generation in progress for Amazon Shipping"',
    )
    expect(readLabel({ status: false, remarks: 'see https://x.test/secret?sig=1' }).said).toBe(
      'status false, "see <link>", labelData null, fields status, remarks',
    )
  })
})

describe('getLabel for a fresh Amazon Shipping booking', () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])
  const AWB = '376169278957'
  const ref = { waybill: AWB, providerRef: '2580-2' }
  const track = () =>
    json({
      success: true,
      records: [{ shipment_details: [{ shipment_id: '52612249712', awb: AWB }] }],
    })
  const pending = () =>
    json({
      status: true,
      remarks: 'Label(s) generated successfully.',
      labelData: [
        { shipmentId: '52612249712', labelURL: '', labelRemarks: 'Label is being generated' },
      ],
    })

  it('asks again after a short pause and prints once the label comes', async () => {
    let asks = 0
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': track,
      '/rapidshyp/apis/v1/generate_label': () => {
        asks += 1
        return asks < 3
          ? pending()
          : json({ status: true, labelData: [{ labelURL: 'https://s3.test/2580.pdf' }] })
      },
      '/2580.pdf': () => new Response(pdf),
    })
    const waits: number[] = []
    const p = new RapidshypProvider({
      ...config,
      fetchImpl: f.impl,
      wait: async (ms) => {
        waits.push(ms)
      },
    })
    const label = await p.getLabel(AWB, ref)
    expect(Array.from(label.body)).toEqual(Array.from(pdf))
    expect(asks).toBe(3)
    expect(waits).toEqual([...LABEL_RETRY_WAITS_MS])
  })

  it('returns an inline PDF without fetching a link', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': track,
      '/rapidshyp/apis/v1/generate_label': () =>
        json({ status: true, labelData: [{ shipmentId: '52612249712', label: btoa('%PDF-1') }] }),
    })
    const label = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).getLabel(AWB, ref)
    expect(new TextDecoder().decode(label.body)).toBe('%PDF-1')
    expect(f.paths()).toEqual(['track_order', 'generate_label'])
  })

  it('still none: the message carries what RapidShyp said, then the panel hint', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': track,
      '/rapidshyp/apis/v1/generate_label': pending,
    })
    const err = await new RapidshypProvider({ ...config, fetchImpl: f.impl, wait: async () => {} })
      .getLabel(AWB, ref)
      .catch((e: unknown) => e as CourierError)
    expect(err).toBeInstanceOf(CourierError)
    expect(err.message).toBe(
      `RapidShyp gave no label for AWB ${AWB} yet (RapidShyp said: shipment 52612249712: status true, "Label(s) generated successfully.", labelData: fields shipmentId, labelURL, labelRemarks labelURL "" "Label is being generated"). Download it from the RapidShyp panel (order 2580-2) for now.`,
    )
    expect(err.reason).toContain('Label is being generated')
    expect(describeCourierFailureForStaff(err)).toBe(err.message)
    // Three asks for the AWB's shipment; the order lookup finds the same one, so no more.
    expect(f.paths().filter((p) => p === 'generate_label')).toHaveLength(3)
  })
})
