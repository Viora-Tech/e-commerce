import { describe, expect, it } from 'vitest'
import { ordersCopy } from '../src/data/orders'
import { orderActions } from '../src/lib/order-actions'
import { orderEvents, promisedBy } from '../src/lib/order-events'
import {
  filterCount,
  filterForTab,
  filterInput,
  NO_FILTER,
  needsAllTab,
} from '../src/lib/order-filter'
import { rowChips } from '../src/lib/order-status'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 8, minute))

const order = {
  placedAt: at(0),
  checkoutPaidAt: at(1),
  fulfilledAt: null,
  deliveredAt: null,
  payments: [{ status: 'captured', amountPaise: 249900, methodDetail: { kind: 'upi' } }],
  refunds: [],
  notes: [],
  shipment: null,
} as unknown as Parameters<typeof orderEvents>[0]

const message = (over: object) => ({
  id: 'm',
  channel: 'whatsapp',
  template: 'order_placed',
  status: 'sent',
  createdAt: at(2),
  ...over,
})

const titles = (notifications: object[] | undefined) =>
  orderEvents(
    { ...order, notifications } as unknown as Parameters<typeof orderEvents>[0],
    ordersCopy.detail,
  ).map((e) => e.title)

describe('order timeline', () => {
  it('names the money and the message in the order they happened', () => {
    expect(titles([message({})])).toEqual([
      'Order placed',
      'Paid ₹2,499 by UPI',
      'Confirmation sent on WhatsApp',
    ])
  })

  it('says what could not be sent and leaves out what never went', () => {
    expect(titles([message({ status: 'failed', channel: 'platform_email' })]).at(-1)).toBe(
      'Confirmation could not be sent by email',
    )
    expect(titles([message({ status: 'queued' }), message({ status: 'skipped' })])).toHaveLength(2)
    expect(titles([message({ template: 'brand_new', channel: 'pigeon' })]).at(-1)).toBe(
      'Message sent',
    )
  })

  it('reads an answer from a server without messages', () => {
    expect(titles(undefined)).toHaveLength(2)
  })

  it('promises a day only while the parcel is still to come', () => {
    const shipping = { delivery: { promisedLatest: '2026-12-21' } }
    const open = { status: 'open', fulfillmentStatus: 'fulfilled', shipping }
    expect(promisedBy(open)).toBe('2026-12-21')
    expect(promisedBy({ ...open, fulfillmentStatus: 'delivered' })).toBeNull()
    expect(promisedBy({ ...open, status: 'cancelled' })).toBeNull()
    expect(promisedBy({ ...open, shipping: null })).toBeNull()
  })
})

describe('order filter', () => {
  it('asks for nothing until something is picked', () => {
    expect(filterInput(NO_FILTER)).toEqual({})
    expect(filterCount(NO_FILTER)).toBe(0)
  })

  it('starts the last 7 days at midnight in India, today included', () => {
    // 18 Dec 2026, 01:30 in India.
    const now = new Date('2026-12-17T20:00:00Z')
    expect(filterInput({ ...NO_FILTER, placed: 'week' }, now)).toEqual({
      placedFrom: '2026-12-11T18:30:00.000Z',
    })
    expect(filterInput({ ...NO_FILTER, placed: 'today' }, now)).toEqual({
      placedFrom: '2026-12-17T18:30:00.000Z',
    })
  })

  it('moves to All for money and parcel, and a tab takes those two back', () => {
    const f = { ...NO_FILTER, pay: 'cod' as const, placed: 'month' as const }
    expect(needsAllTab(f)).toBe(true)
    expect(filterForTab(f)).toEqual({ ...NO_FILTER, placed: 'month' })
    expect(needsAllTab(filterForTab(f))).toBe(false)
  })
})

describe('COD and label', () => {
  const cod = {
    status: 'open',
    paymentStatus: 'unpaid',
    fulfillmentStatus: 'unfulfilled',
    paymentMethod: 'cod',
  }

  it('asks to confirm only when the app waits for a yes', () => {
    expect(rowChips(cod).map((c) => c.key)).toEqual(['cod', 'notShipped'])
    expect(rowChips({ ...cod, toConfirm: true })[0]?.key).toBe('codConfirm')
  })

  it('says the label is ready until the courier has the parcel', () => {
    const booked = { ...cod, fulfillmentStatus: 'fulfilled', deliveryStatus: 'created' }
    expect(rowChips({ ...booked, labelLive: true })[1]?.key).toBe('labelReady')
    expect(rowChips({ ...booked, labelLive: null })[1]?.key).toBe('shipped')
    expect(rowChips({ ...booked, deliveryStatus: 'in_transit', labelLive: true })[1]?.key).toBe(
      'shipped',
    )
  })

  it('offers "confirmed" in the menu to those who may, until it ships', () => {
    const o = { ...cod, importedFrom: null, hold: null, shipment: null, codVerification: 'pending' }
    expect(orderActions(o)).toContain('confirmCod')
    expect(orderActions(o, { fulfil: true, write: false })).not.toContain('confirmCod')
    expect(orderActions({ ...o, codVerification: 'confirmed' })).not.toContain('confirmCod')
    expect(orderActions({ ...o, fulfillmentStatus: 'fulfilled' })).not.toContain('confirmCod')
  })
})
