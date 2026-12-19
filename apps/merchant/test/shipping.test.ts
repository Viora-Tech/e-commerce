/** The app's Create shipment choices, the order menu, pickup days and the parcel chips. */
import { describe, expect, it } from 'vitest'
import { isQueued, isUnsure } from '@/lib/api-error'
import { canCreateShipment, orderActions } from '@/lib/order-actions'
import { pickupDays, pickupOutcome, startingDay, timeWords } from '@/lib/pickup-days'
import {
  bookingInput,
  CUSTOM_BOX,
  courierList,
  newShipment,
  notInStock,
  openParcels,
  packageFor,
  parsePackage,
  pickedRow,
  quoteParcel,
  rowPrice,
  startsInsured,
  withBox,
} from '@/lib/ship-flow'
import { shipmentChip } from '@/lib/shipment-status'
import type { CourierRow, DraftOrder, DraftParcel, ShipmentDraft } from '@/lib/shipment-types'

const line = (title: string, quantity: number, inStock: number, preorder = false) => ({
  id: title,
  title,
  quantity,
  availability: { inStock, preorder: preorder ? { arrivesOn: null } : null, restockOn: null },
})
const parcel = (over: Partial<DraftParcel> = {}) =>
  ({
    id: 'p1',
    position: 1,
    lines: [line('Mouse', 1, 1)],
    valuePaise: 449_900,
    weightGrams: 350,
    dimensionsCm: null,
    pickupLocationId: 'loc',
    ...over,
  }) as DraftParcel
const order = (over: Partial<DraftOrder> = {}) =>
  ({ orderId: 'o1', paymentMode: 'cod', parcels: [parcel()], ...over }) as DraftOrder
const draft = {
  boxes: [{ id: 'b1', name: 'Small', lengthCm: 20, widthCm: 15, heightCm: 8, weightGrams: 50 }],
  defaultBoxId: 'b1',
  insureByDefault: false,
} as unknown as ShipmentDraft
const row = (key: string, pricePaise: number | null, over: Partial<CourierRow> = {}) =>
  ({
    optionKey: key,
    providerId: key,
    providerLabel: `${key} Surface`,
    serviceId: 'S',
    pricePaise,
    minTransitDays: null,
    problem: null,
    badges: [],
    insurance: null,
    ...over,
  }) as unknown as CourierRow
const fee = (pricePaise: number, source = 'protect') =>
  ({ source, pricePaise }) as unknown as CourierRow['insurance']

describe('package', () => {
  it('starts with the parcel weight, the store box and the cash to collect', () => {
    const form = packageFor(order(), parcel(), draft)
    expect(form).toMatchObject({ boxId: 'b1', weightGrams: '350', length: '20', codAmount: '4499' })
    expect(parsePackage(form, true)).toEqual({
      weightGrams: 350,
      dimensionsCm: { length: 20, width: 15, height: 8 },
      codAmountPaise: 449_900,
    })
  })
  it('waits while the weight, half a box size or the cash is missing', () => {
    const form = packageFor(order(), parcel(), draft)
    expect(parsePackage({ ...form, weightGrams: '' }, false)).toBeNull()
    expect(parsePackage({ ...form, weightGrams: '0' }, false)).toBeNull()
    expect(parsePackage({ ...form, height: '' }, false)).toBeNull()
    expect(parsePackage({ ...form, height: '0.5' }, false)).toBeNull()
    expect(parsePackage({ ...form, codAmount: '' }, true)).toBeNull()
    expect(parsePackage({ ...form, codAmount: '0' }, true)).toBeNull()
    expect(
      parsePackage({ ...form, length: '', width: '', height: '' }, false)?.dimensionsCm,
    ).toBeUndefined()
  })
  it('keeps the typed size when Own size is picked', () => {
    const form = packageFor(order(), parcel(), draft)
    expect(withBox(form, CUSTOM_BOX, parcel(), draft.boxes)).toMatchObject({
      boxId: CUSTOM_BOX,
      length: '20',
    })
  })
  it('leaves held parcels out and names what is not in stock', () => {
    const held = parcel({ id: 'p2', status: 'on_hold' })
    expect(openParcels(order({ parcels: [held, parcel()] })).map((p) => p.id)).toEqual(['p1'])
    const lines = [line('In', 1, 1), line('Short', 2, 1), line('Pre', 1, 1, true)]
    expect(notInStock(parcel({ lines: lines as DraftParcel['lines'] }))).toEqual(['Short', 'Pre'])
  })
})

describe('couriers', () => {
  const rows = [
    row('no', null, { problem: 'not_serviceable' }),
    row('dear', 15_000, { chosenAtCheckout: true }),
    row('cheap', 8_000, { insurance: fee(9_000) }),
    row('mid', 9_000, { insurance: fee(500) }),
    row('counter', 100, { needsTrackingNumber: true }),
  ]
  const keys = (list: CourierRow[]) => list.map((r) => r.optionKey)

  it('puts the shopper route first, then the recommended, then by price, problems last', () => {
    expect(keys(courierList(rows, false))).toEqual(['dear', 'cheap', 'mid', 'no'])
    expect(pickedRow(courierList(rows, false), null)?.optionKey).toBe('dear')
  })
  it('works the badges out again on insured prices, and keeps the courier price on the row', () => {
    const list = courierList(rows, true)
    expect(keys(list)).toEqual(['dear', 'mid', 'cheap', 'no'])
    const mid = list[1] as CourierRow
    expect(mid.badges).toContain('recommended')
    expect(mid.pricePaise).toBe(9_000)
    expect(rowPrice(mid, true)).toBe(9_500)
  })
  it('adds nothing when the courier price already holds the insurance', () => {
    expect(rowPrice(row('x', 5_000, { insurance: fee(300, 'courier') }), true)).toBe(5_000)
  })
  it('never picks a courier that cannot take the parcel', () => {
    const list = courierList(rows, false)
    expect(pickedRow(list, 'no')?.optionKey).toBe('dear')
    expect(pickedRow(list, 'mid')?.optionKey).toBe('mid')
    expect(pickedRow(courierList([rows[0] as CourierRow], false), null)).toBeNull()
  })
  it('starts insured when the shopper paid for it', () => {
    expect(startsInsured(undefined, draft)).toBe(false)
    expect(startsInsured({ checkout: { insured: true } } as never, draft)).toBe(true)
  })
})

describe('booking', () => {
  it('sends the tapped service, the cash and the price before insurance', () => {
    const parsed = parsePackage(packageFor(order(), parcel(), draft), true)
    if (!parsed) throw new Error('package')
    expect(quoteParcel(order(), parcel(), parsed)).toMatchObject({
      fulfillmentOrderId: 'p1',
      pickupLocationId: 'loc',
      declaredValuePaise: 449_900,
    })
    expect(
      bookingInput(order(), parcel(), parsed, row('d', 9_000, { insurance: fee(500) }), true),
    ).toEqual({
      orderId: 'o1',
      providerId: 'd',
      serviceId: 'S',
      serviceLabel: 'd Surface',
      fulfillmentOrderId: 'p1',
      pickupLocationId: 'loc',
      weightGrams: 350,
      dimensionsCm: { length: 20, width: 15, height: 8 },
      paymentMode: 'cod',
      codAmountPaise: 449_900,
      insured: true,
      quotedChargePaise: 9_000,
    })
  })
  it('after a lost answer, finds a new live shipment and nothing else', () => {
    expect(newShipment({ id: 's2', status: 'created' }, 's1')?.id).toBe('s2')
    expect(newShipment({ id: 's1', status: 'created' }, 's1')).toBeNull()
    expect(newShipment({ id: 's2', status: 'cancelled' }, null)).toBeNull()
    expect(newShipment(null, null)).toBeNull()
  })
  it('tells a refusal from a lost answer', () => {
    expect(isUnsure(new TypeError('Network request failed'))).toBe(true)
    expect(isUnsure({ code: 'BAD_REQUEST', status: 400 })).toBe(false)
    expect(isQueued({ code: 'APPROVAL_QUEUED', status: 403 })).toBe(true)
  })
})

describe('order menu', () => {
  const open = {
    status: 'open',
    importedFrom: null,
    fulfillmentStatus: 'unfulfilled',
    paymentStatus: 'paid',
    paymentMethod: 'prepaid',
    hold: null,
    shipment: null,
  }
  const booked = {
    status: 'created',
    cancelBlock: null,
    courierReturns: true,
    canRequestPickup: true,
    sameBoxAs: null,
  }
  it('ships paid or COD orders that are open, ours and not held', () => {
    expect(canCreateShipment(open)).toBe(true)
    expect(canCreateShipment({ ...open, paymentStatus: 'unpaid' })).toBe(false)
    expect(canCreateShipment({ ...open, paymentStatus: 'unpaid', paymentMethod: 'cod' })).toBe(true)
    expect(canCreateShipment({ ...open, hold: {} })).toBe(false)
    expect(canCreateShipment({ ...open, importedFrom: 'shopify' })).toBe(false)
    expect(canCreateShipment({ ...open, fulfillmentStatus: 'fulfilled' })).toBe(false)
  })
  it('offers only what the server would take', () => {
    expect(orderActions(open)).toEqual(['hold'])
    expect(orderActions({ ...open, hold: {} })).toEqual(['release'])
    const packed = { ...open, fulfillmentStatus: 'fulfilled' }
    expect(orderActions({ ...packed, shipment: booked })).toEqual(['pickup', 'cancelShipment'])
    expect(orderActions({ ...packed, shipment: { ...booked, sameBoxAs: {} } })).toEqual([])
    const moving = { ...booked, status: 'in_transit', canRequestPickup: false }
    expect(orderActions({ ...packed, shipment: moving })).toEqual(['sendBack'])
    expect(orderActions({ ...packed, shipment: { ...moving, courierReturns: false } })).toEqual([])
  })
})

describe('pickup', () => {
  // Friday 18 Dec 2026, 13:00 and 15:00 in India.
  const before = new Date('2026-12-18T07:30:00Z')
  const after = new Date('2026-12-18T09:30:00Z')
  it('offers today until 2 pm, tomorrow and the next working day', () => {
    expect(pickupDays(before).map((d) => d.date)).toEqual([
      '2026-12-18',
      '2026-12-19',
      '2026-12-21',
    ])
    expect(pickupDays(before)[0]?.pastCutoff).toBe(false)
    expect(startingDay(pickupDays(after), new Set())).toBe('2026-12-19')
    expect(startingDay(pickupDays(before), new Set(['2026-12-19']))).toBe('2026-12-19')
  })
  it('never calls a refusal or a saved note a booked pickup', () => {
    expect(pickupOutcome([{ status: 'scheduled' }]).kind).toBe('booked')
    expect(pickupOutcome([{ status: 'requested' }]).kind).toBe('recorded')
    expect(pickupOutcome([{ status: 'scheduled' }, { status: 'failed', error: 'No' }])).toEqual({
      kind: 'failed',
      error: 'No',
    })
    expect(pickupOutcome([]).kind).toBe('failed')
  })
  it('says times the way people do', () => {
    expect(timeWords('14:00')).toBe('2:00 pm')
    expect(timeWords('09:30:00')).toBe('9:30 am')
  })
})

describe('parcel chip', () => {
  const s = { status: 'in_transit', ndrStatus: null, pickupId: null, daysWithoutScan: 1 }
  it('says the most urgent thing first', () => {
    expect(shipmentChip(s).key).toBe('in_transit')
    expect(shipmentChip({ ...s, daysWithoutScan: 7 }).key).toBe('stuck')
    expect(shipmentChip({ ...s, daysWithoutScan: 9, ndrStatus: 'pending' }).key).toBe('failed')
    const created = { ...s, status: 'created', daysWithoutScan: null }
    expect(shipmentChip(created).key).toBe('needsPickup')
    expect(shipmentChip({ ...created, pickupId: 'x' }).key).toBe('pickupBooked')
  })
})
