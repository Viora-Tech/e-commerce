import { CourierError, type CreateShipmentInput, type SavedCourierOrder } from '@commerce/shipping'
import { describe, expect, it } from 'vitest'
import { ShipglobalProvider } from '../src/shipglobal'
import { answerShape, findTrackingNumber } from '../src/tracking-number'

/* ShipGlobal saves the order (order/add) and takes the money (getLabel) in two calls. These
 * tests are about everything that can happen between the two. No real call is ever made. */

const NUMBER = 'SG32607086295274'
const LABEL = { success: true, tracking: NUMBER, label: 'JVBERi0xLjQK' }
const EMPTY_WALLET = { success: false, error: 'Insufficient wallet balance' }
const CANCELLED = { success: true, msg: 'Order Cancelled Successfully' }

type Answer = unknown | (() => Response | Promise<Response>)
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const timeout = () => {
  throw new DOMException('timed out', 'TimeoutError')
}
const events = (...codes: string[]) => ({
  success: true,
  data: {
    awbEvents: codes.map((code, i) => ({
      awb_history_datetime: `2026-11-0${i + 1} 10:00:00`,
      awb_history_comment: code,
      awb_event_code: code,
    })),
  },
})

/** ShipGlobal, answering each path from a list (the last answer repeats), and its memory here. */
function shipglobal(
  answers: Partial<Record<'add' | 'getLabel' | 'tracking' | 'cancelRefundOrder', Answer[]>>,
) {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const memory = new Map<string, SavedCourierOrder>()
  const fetchImpl: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.split('/').at(-1) as keyof typeof answers
    const list = answers[path] ?? []
    const n = calls.filter((c) => c.path === path).length
    calls.push({ path, body: JSON.parse(String(init?.body)) })
    const answer = list[Math.min(n, list.length - 1)]
    if (answer === undefined) return json({ success: false, error: 'No data found' })
    return typeof answer === 'function' ? answer() : json(answer)
  }
  const p = new ShipglobalProvider({
    username: 'waimers-api',
    password: 'not-a-real-password',
    originPincode: '131028',
    originCity: 'Sonipat',
    service: 'ShipGlobal Direct',
    now: () => new Date('2026-12-21T06:30:00Z'),
    fetchImpl,
  })
  const book = (change: Partial<CreateShipmentInput> = {}) =>
    p.createShipment({
      ...parcel,
      ...change,
      savedOrders: [...memory.values()],
      saveOrder: async (o) => void memory.set(o.number, o),
      forgetOrder: async (n) => void memory.delete(n),
    })
  const fails = (change?: Partial<CreateShipmentInput>) =>
    book(change).then(
      () => {
        throw new Error('it booked')
      },
      (e) => e as CourierError,
    )
  return { p, calls, memory, book, fails, paths: () => calls.map((c) => c.path) }
}

const parcel: CreateShipmentInput = {
  orderId: '0b7f3c1e-1111-4a5b-9c2d-000000001042',
  orderNumber: 1042,
  to: {
    name: 'Jane Doe',
    line1: '116 Marine Dr',
    city: 'Graford',
    state: 'TX',
    pincode: '76449',
    country: 'US',
    phone: '+1 940 282 5665',
    email: 'jane@example.com',
  },
  from: {
    name: 'Waimers',
    line1: 'Plot 4',
    city: 'Sonipat',
    state: 'HR',
    pincode: '131028',
    country: 'IN',
    phone: '09999999998',
  },
  lines: [{ title: 'Mousepad', quantity: 1, unitPricePaise: 199900, hsCode: '39269099' }],
  paymentMode: 'prepaid',
  codAmountPaise: 0,
  valuePaise: 199900,
  weightGrams: 1200,
  dimensionsCm: { length: 30, width: 20, height: 4 },
}

describe('finding the tracking number', () => {
  const ours = { order_reference: parcel.orderId, invoice_no: '1042' }

  it.each([
    [{ tracking: NUMBER }],
    [{ tracking_no: NUMBER }],
    [{ data: { trackingNumber: NUMBER } }],
    [{ order: { awb_no: NUMBER } }],
    [{ result: [{ order_tracking: NUMBER }] }],
    [{ data: { order: { reference_code: NUMBER } } }],
    [{ msg: `Order added. Tracking number is ${NUMBER}.` }],
    [{ data: NUMBER }],
    [{ data: [NUMBER] }],
  ])('reads it from %j', (answer) => {
    expect(findTrackingNumber({ success: true, ...answer }, ours)).toBe(NUMBER)
  })

  it('takes a known key even when the number looks different', () => {
    expect(findTrackingNumber({ data: { tracking: 'SG111' } }, ours)).toBe('SG111')
  })

  it.each([
    [{ order_reference: parcel.orderId, invoice_no: '1042' }],
    [{ data: { order_id: 88231907, id: '4277696' } }],
    [{ data: { customer_shipping_mobile: '+19402825665' } }],
    [{ tracking: 88231907 }],
    [{ tracking: '1042' }],
    [{ tracking: '' }],
    [{ msg: 'SGST added' }],
  ])('never mistakes %j for it', (answer) => {
    expect(findTrackingNumber({ success: true, ...answer }, ours)).toBeNull()
  })

  it('is not fooled by our own invoice number, or by two different numbers', () => {
    expect(
      findTrackingNumber(
        { data: { invoice_no: 'SG20261221', note: 'SG20261221' } },
        { ...ours, invoice_no: 'SG20261221' },
      ),
    ).toBeNull()
    expect(findTrackingNumber({ a: NUMBER, b: 'SG3231107366132' }, ours)).toBeNull()
  })

  it('describes an answer by its key names, never its values', () => {
    const shape = answerShape(
      {
        success: true,
        msg: 'Saved for Jane Doe, jane@example.com, +1 940 282 5665',
        data: { order_id: 88231, customer_shipping_firstname: 'Jane', items: [{ name: 'x' }] },
      },
      { ...ours, customer_shipping_firstname: 'Jane', customer_shipping_lastname: 'Doe' },
    )
    expect(shape.fields).toBe(
      'success, msg, data.order_id, data.customer_shipping_firstname, data.items[].name',
    )
    expect(shape.orderId).toBe('88231')
    expect(shape.said).toContain('Saved for')
    expect(shape.said).not.toMatch(/Jane|Doe|example\.com|940|5665/)
  })
})

describe('a booking ShipGlobal saved but was not paid for', () => {
  it('says to add money, and pays for the same order on the next click', async () => {
    const sg = shipglobal({ add: [{ data: { awb: NUMBER } }], getLabel: [EMPTY_WALLET, LABEL] })
    const err = await sg.fails()
    expect(err).toBeInstanceOf(CourierError)
    expect(err.kind).toBe('rejected')
    expect(err.message).toContain(NUMBER)
    expect(err.message).toMatch(/Add money to your ShipGlobal wallet, then click Create shipment/)
    expect(err.message).not.toMatch(/panel/)
    expect(err.detail).toEqual({
      code: 'saved_order',
      step: 'add_money',
      number: NUMBER,
      said: 'Insufficient wallet balance',
    })
    expect([...sg.memory.values()]).toEqual([
      { number: NUMBER, payment: 'unpaid', details: expect.any(String) },
    ])

    const booked = await sg.book()
    expect(booked.waybill).toBe(NUMBER)
    expect(booked.documents).toHaveLength(1)
    expect(sg.paths()).toEqual(['add', 'getLabel', 'tracking', 'getLabel'])
  })

  it('remembers the order before it asks for the label', async () => {
    let known: SavedCourierOrder[] = []
    const sg = shipglobal({
      add: [{ tracking: NUMBER }],
      getLabel: [
        () => {
          known = [...sg.memory.values()]
          return json(LABEL)
        },
      ],
    })
    await sg.book()
    expect(known).toMatchObject([{ number: NUMBER, payment: 'unclear' }])
  })

  it('keeps nothing of the shopper in what it remembers', async () => {
    const sg = shipglobal({ add: [{ tracking: NUMBER }], getLabel: [EMPTY_WALLET] })
    await sg.fails()
    expect(JSON.stringify([...sg.memory.values()])).not.toMatch(/Jane|Marine|example|5665/)
  })

  it('does not call another refusal an empty wallet', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }],
      getLabel: [{ success: false, error: 'KYC is pending' }],
    })
    const err = await sg.fails()
    expect(err.message).toContain('KYC is pending')
    expect(err.message).not.toMatch(/Add money/)
    expect(err.detail).toMatchObject({ step: 'label_refused', number: NUMBER })
  })

  it('records it without paying when it was paid in ShipGlobal meanwhile', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }],
      getLabel: [EMPTY_WALLET],
      tracking: [events('SGE_001', 'SGE_101')],
    })
    await sg.fails()
    const booked = await sg.book()
    expect(booked.waybill).toBe(NUMBER)
    expect(booked.bookingNote).toMatch(/already paid/)
    expect(sg.paths().filter((p) => p === 'getLabel')).toHaveLength(1)
  })

  it('makes a new order when it was cancelled in ShipGlobal meanwhile', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }, { tracking: 'SG3231107366132' }],
      getLabel: [EMPTY_WALLET, { success: false, error: 'Order is cancelled' }, LABEL],
    })
    await sg.fails()
    expect((await sg.book()).waybill).toBe('SG3231107366132')
    expect(sg.memory.has(NUMBER)).toBe(false)
  })
})

describe('a label call that never answered', () => {
  const unclear = (more: Parameters<typeof shipglobal>[0] = {}) =>
    shipglobal({ add: [{ tracking: NUMBER }], getLabel: [timeout], ...more })

  it('never pays a second time by itself', async () => {
    const sg = unclear()
    const first = await sg.fails()
    expect(first.detail).toMatchObject({ step: 'unclear', number: NUMBER })
    expect(sg.memory.get(NUMBER)?.payment).toBe('unclear')
    const second = await sg.fails()
    expect(second.detail).toMatchObject({ step: 'will_replace', number: NUMBER })
    expect(sg.paths()).toEqual(['add', 'getLabel', 'tracking'])
  })

  it('records the order when tracking shows it was paid', async () => {
    const sg = unclear({ tracking: [events('SGE_002')] })
    await sg.fails()
    expect((await sg.book()).waybill).toBe(NUMBER)
    expect(sg.paths()).toEqual(['add', 'getLabel', 'tracking'])
  })

  it('cancels it with a refund and starts again once the person was told', async () => {
    const sg = unclear({
      add: [{ tracking: NUMBER }, { tracking: 'SG3231107366132' }],
      getLabel: [timeout, LABEL],
      cancelRefundOrder: [CANCELLED],
    })
    await sg.fails()
    await sg.fails()
    expect((await sg.book()).waybill).toBe('SG3231107366132')
    expect(sg.calls.find((c) => c.path === 'cancelRefundOrder')?.body).toEqual({ tracking: NUMBER })
  })

  it('says to look first when saving the order itself never answered', async () => {
    const sg = shipglobal({ add: [timeout] })
    const err = await sg.fails()
    expect(err.message).toMatch(/1042/)
    expect(err.message).toMatch(/before you click Create shipment again/)
    expect(sg.memory.size).toBe(0)
  })
})

describe('a parcel that changed after ShipGlobal saved it', () => {
  it.each([
    ['service', { serviceId: 'UPS' }],
    ['weight', { weightGrams: 900 }],
    ['box', { dimensionsCm: { length: 10, width: 10, height: 10 } }],
    ['address', { to: { ...parcel.to, line1: '9 Other St' } }],
    [
      'declared value',
      { lines: [{ ...parcel.lines[0], customsPaise: 189_900 } as (typeof parcel.lines)[0]] },
    ],
    ['items', { lines: [{ ...parcel.lines[0], quantity: 2 } as (typeof parcel.lines)[0]] }],
  ])('cancels the old order and adds a new one when the %s changed', async (_, change) => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }, { tracking: 'SG3231107366132' }],
      getLabel: [EMPTY_WALLET, LABEL],
      cancelRefundOrder: [CANCELLED],
    })
    await sg.fails()
    expect((await sg.book(change)).waybill).toBe('SG3231107366132')
    expect(sg.paths()).toEqual([
      'add',
      'getLabel',
      'tracking',
      'cancelRefundOrder',
      'add',
      'getLabel',
    ])
    expect(sg.calls.at(-1)?.body).toMatchObject({ tracking: 'SG3231107366132' })
  })

  it('declares what the GST invoice says the goods sold for (order #2575)', async () => {
    const sg = shipglobal({ add: [{ tracking: NUMBER }], getLabel: [LABEL] })
    await sg.book({
      valuePaise: 14_78_000,
      lines: [
        {
          title: 'Mouse',
          quantity: 1,
          unitPricePaise: 12_00_000,
          customsPaise: 11_49_900,
          hsCode: '84716060',
        },
      ],
    })
    expect(sg.calls[0]?.body.vendor_order_items).toMatchObject([
      { vendor_order_item_quantity: '1', vendor_order_item_unit_price: '11499' },
    ])
  })

  it('is still the same parcel on another day', async () => {
    const sg = shipglobal({ add: [{ tracking: NUMBER }], getLabel: [EMPTY_WALLET, LABEL] })
    await sg.fails()
    Object.assign(sg.p, { now: () => new Date('2026-12-24T06:30:00Z') })
    expect((await sg.book()).waybill).toBe(NUMBER)
  })

  it('adds nothing when ShipGlobal will not cancel the old one', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }],
      getLabel: [EMPTY_WALLET],
      cancelRefundOrder: [{ success: false, error: 'Not allowed' }],
    })
    await sg.fails()
    const err = await sg.fails({ weightGrams: 900 })
    expect(err.detail).toMatchObject({ step: 'not_cancelled', number: NUMBER })
    expect(err.message).toContain('Not allowed')
    expect(sg.paths().filter((p) => p === 'add')).toHaveLength(1)
    expect(sg.memory.has(NUMBER)).toBe(true)
  })

  it('never cancels one the courier already has', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }],
      getLabel: [EMPTY_WALLET],
      tracking: [events('SGE_104')],
    })
    for (let i = 0; i < 3; i++) await sg.fails(i ? { weightGrams: 900 } : {})
    expect((await sg.fails({ weightGrams: 900 })).detail).toMatchObject({ step: 'on_its_way' })
    expect(sg.paths()).not.toContain('cancelRefundOrder')
  })

  it('asks before cancelling one that was paid in ShipGlobal', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }, { tracking: 'SG3231107366132' }],
      getLabel: [EMPTY_WALLET, LABEL],
      tracking: [events('SGE_101')],
      cancelRefundOrder: [CANCELLED],
    })
    await sg.fails()
    expect((await sg.fails({ weightGrams: 900 })).detail).toMatchObject({ step: 'paid_before' })
    expect(sg.paths()).not.toContain('cancelRefundOrder')
    expect((await sg.book({ weightGrams: 900 })).waybill).toBe('SG3231107366132')
  })
})

describe('an order ShipGlobal refuses or answers oddly', () => {
  it.each(['Invoice number already exists', 'Duplicate order reference'])(
    'explains "%s"',
    async (error) => {
      const sg = shipglobal({ add: [{ success: false, error }] })
      const err = await sg.fails()
      expect(err.detail).toEqual({ code: 'order_exists', invoice: '1042', said: error })
      expect(err.message).toMatch(/already in your ShipGlobal panel/)
      expect(err.message).toMatch(/Ship it yourself/)
    },
  )

  it('does not send the person to pay for an order it just cancelled', async () => {
    const sg = shipglobal({
      add: [{ tracking: NUMBER }, { success: false, error: 'Invoice number already exists' }],
      getLabel: [EMPTY_WALLET],
      cancelRefundOrder: [CANCELLED],
    })
    await sg.fails()
    const err = await sg.fails({ weightGrams: 900 })
    expect(err.detail).toMatchObject({ code: 'order_exists', replaced: NUMBER })
    expect(err.message).toMatch(/was cancelled/)
    expect(sg.memory.size).toBe(0)
  })

  it('names the fields that came back when there is no number', async () => {
    const sg = shipglobal({
      add: [{ success: true, msg: 'Order saved', data: { order_id: 88231, city: 'Graford' } }],
    })
    const err = await sg.fails()
    expect(err.kind).toBe('bad_response')
    expect(err.message).toContain('Order saved')
    expect(err.message).toContain('data.order_id')
    expect(err.message).toContain('88231')
    expect(err.message).not.toContain('Graford')
    expect(err.detail).toMatchObject({ code: 'no_number', orderId: '88231' })
  })
})

describe('taking back a saved order of a cancelled order', () => {
  const saved: SavedCourierOrder = { number: NUMBER, details: 'x', payment: 'unpaid' }

  it('cancels an unpaid one, and leaves a paid one alone', async () => {
    const unpaid = shipglobal({ cancelRefundOrder: [CANCELLED] })
    expect(await unpaid.p.cancelSavedOrder(saved)).toBe('cancelled')
    const paid = shipglobal({ tracking: [events('SGE_102')] })
    expect(await paid.p.cancelSavedOrder(saved)).toBe('paid')
    expect(paid.paths()).toEqual(['tracking'])
  })
})
