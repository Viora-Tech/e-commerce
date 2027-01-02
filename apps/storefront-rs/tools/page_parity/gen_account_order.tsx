/**
 * Exact-HTML cases for the account's order page (`/account/orders/<n>`) on a Blocks theme (Rust
 * `render/account/order.rs`): React's own `AccountOrderPage`
 * (`app/-s/[storeId]/account/(signed-in)/orders/[number]/page.tsx`) inside its `SignedInLayout`
 * (`AccountFrame`, `AccountNav`), async components awaited in place, then `renderToString`.
 *
 * Each case is the page's inputs as the page reads them: the signed-in shopper, the query
 * (`reorder`, `return`), the checkout branding, the store's time zone, `getCustomerOrder`'s answer,
 * the store's checkout methods (for the payment label), `orderReturnState` (its policy switches,
 * the return window and the returns so far), `orderAftercare` (the exchange window, warranty
 * cover, the exchanges and claims) and `shopperOrderActions`; for a balance still owed, the order
 * row and `store.preorder` the page reads for `balanceView` (`balanceOrder`, `preorder`: the real
 * `balanceView` and `BalanceDue` run on them). Rust reads the same inputs from the database and
 * must write the same bytes. Nothing on this page is handed back any more
 * are throwing stubs here: no case reaches them. Document links come from the
 * case (`links`, through the `getRegistries` stub).
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-order.tsx <account_order_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import AccountOrderPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/orders/[number]/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_order.tsx <account_order_cases.json>')

type Json = Record<string, unknown>
type Case = {
  name: string
  query: Record<string, string>
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Json
  timeZone: string
  order: Json
  methods: { id: string; label: string }[]
  reviews?: { items: { lineId: string; productId: string; reviewed: number | null }[]; maxPhotos: number; knownName: string }
  returns: {
    policy: { enabled: boolean; exchanges: boolean; warranty: { enabled: boolean } }
    eligibility: { open: boolean; why: string; closesAt: string | null; daysLeft: number | null }
    returns: unknown[]
  }
  aftercare: {
    exchange: { why: string; closesAt: string | null } | null
    cover: {
      open: boolean
      lines: { endsAt: string | null; covered: boolean; claimable: number }[]
    } | null
    requests: unknown[]
  } | null
  selfService: { cancel: { why: string; mode: string }; address: { why: string } } | null
  loyalty?: { account: boolean }
  /** The order row `balanceView` reads when `order.balanceDuePaise > 0`. */
  balanceOrder?: {
    totalPaise: number
    checkoutPaidAt: string | null
    status: string
    balanceDuePaise: number | null
    balancePaidAt: string | null
    depositPaise: number | null
    balanceRequestedAt: string | null
  } | null
  /** `store.preorder` (valid settings only: the stub's `parsePreorderStoreSettings` fills defaults). */
  preorder?: Json | null
  /** The GST invoices app's signed downloads (`getRegistries().orderLinks`), as the page gets them. */
  links?: { label: string; url: string }[]
  /** The market's language (`x-market-locale`, through the `next/headers` stub); English without. */
  locale?: string
}

const branding = {
  logo: null,
  accent: '#6C3BAA',
  button: '#6C3BAA',
  font: 'plus-jakarta-sans',
  corners: 'soft',
  summary: { kind: 'solid', colour: '#FFFFFF', image: null },
  trustBadges: true,
}
const me = { id: 'c1', email: 'asha@shop.in', name: 'Asha Rao', phone: null }
const methods = [
  { id: 'cod', label: 'Cash on delivery' },
  { id: 'razorpay', label: 'UPI, cards and netbanking' },
]
const off = { cancel: { why: 'off', mode: 'request' }, address: { why: 'off' } }
const shut = { cancel: { why: 'shipped', mode: 'request' }, address: { why: 'shipped' } }

function line(n: number, over: Json = {}): Json {
  return {
    id: `l${n}`,
    variantId: `v${n}`,
    productHandle: `claw-aquila-${n}`,
    title: `Claw Aquila ${n}`,
    variantTitle: 'Default',
    quantity: 1,
    unitPricePaise: 249900,
    linePaise: 249900,
    imageUrl: `https://cdn.shop.in/p/${n}.jpg?w=400&h=400`,
    purchasable: true,
    ...over,
  }
}

const address = {
  name: 'Asha Rao',
  line1: '12 MG Road',
  line2: null,
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560001',
  phone: '+919876543210',
}

function order(over: Json): Json {
  return {
    id: 'o1',
    number: 2441,
    placedAt: '2026-12-20T18:45:00.000Z',
    status: 'open',
    paymentStatus: 'paid',
    fulfillmentStatus: 'unfulfilled',
    totalPaise: 249900,
    itemCount: 1,
    payment: 'paid',
    shipment: 'unfulfilled',
    firstImage: null,
    thumbnails: [],
    firstTitle: 'Claw Aquila 1',
    productCount: 1,
    openRequest: false,
    subtotalPaise: 249900,
    shippingPaise: 0,
    discountPaise: 0,
    discountLabel: null,
    paymentAdjustmentPaise: 0,
    paymentAdjustmentLabel: null,
    taxPaise: 38120,
    gst: {
      taxPaise: 38120,
      ratePercent: 18,
      cgstPaise: 19060,
      sgstPaise: 19060,
      igstPaise: 0,
      interState: false,
    },
    paymentMethod: 'razorpay',
    balanceDuePaise: 0,
    parcels: [],
    email: 'asha@shop.in',
    phone: null,
    address,
    lines: [line(1)],
    tracking: null,
    ...over,
  }
}

const enabled = { enabled: true, exchanges: false, warranty: { enabled: true } }
const returnsOff = { enabled: false, exchanges: false, warranty: { enabled: false } }
const notDelivered = { open: false, why: 'not_delivered', closesAt: null, daysLeft: null }
const cover = (open: boolean, lines: { endsAt: string | null; covered: boolean; claimable: number }[]) => ({
  exchange: null,
  cover: { open, lines },
  requests: [],
})

const events = [
  { at: '2026-12-24T09:12:00.000Z', status: 'delivered', description: 'Delivered', location: 'Bengaluru' },
  { at: '2026-12-24T03:40:00.000Z', status: 'out_for_delivery', description: 'Out for delivery' },
  { at: '2026-12-23T18:05:00.000Z', status: 'in_transit', description: 'Bag "received" at <hub> & sorted', location: 'Bengaluru Hub' },
  { at: '2026-12-22T06:30:00.000Z', status: 'picked_up', description: 'Picked up', location: 'New Delhi' },
].reverse()

const base = {
  query: {},
  me,
  branding,
  timeZone: 'Asia/Kolkata',
  methods,
  selfService: off,
} satisfies Partial<Case>

const cases: Case[] = [
  {
    // Placed, nothing shipped: the bar at the start, every help option not open yet.
    ...base,
    name: 'processing-not-delivered',
    order: order({}),
    returns: { policy: enabled, eligibility: notDelivered, returns: [] },
    aftercare: cover(false, [{ endsAt: '2027-12-24T18:29:59.999Z', covered: true, claimable: 0 }]),
    selfService: shut,
  },
  {
    // Delivered with courier tracking: return open, warranty open, GST split, two lines.
    ...base,
    name: 'delivered-return-open',
    order: order({
      shipment: 'delivered',
      fulfillmentStatus: 'delivered',
      subtotalPaise: 399800,
      totalPaise: 399800,
      lines: [line(1), line(2, { variantTitle: 'Black / Large', quantity: 2, unitPricePaise: 74950, linePaise: 149900, imageUrl: null })],
      tracking: {
        waybill: 'DL0012345678',
        provider: 'delhivery',
        trackingUrl: 'https://www.delhivery.com/track/package/DL0012345678?x=1&y=2',
        expectedDate: '2026-12-24',
        events: [...events].reverse(),
      },
    }),
    returns: {
      policy: enabled,
      eligibility: { open: true, why: 'ok', closesAt: '2026-12-31T09:12:00.000Z', daysLeft: 3 },
      returns: [],
    },
    aftercare: cover(true, [
      { endsAt: '2027-12-24T18:29:59.999Z', covered: true, claimable: 1 },
      { endsAt: '2027-06-24T18:29:59.999Z', covered: true, claimable: 2 },
    ]),
    selfService: shut,
  },
  {
    // Cancelled cash on delivery: the notice, no payment pill, the cancelled line, nothing to buy.
    ...base,
    name: 'cancelled-cod',
    order: order({
      status: 'cancelled',
      payment: 'cod',
      paymentStatus: 'pending',
      paymentMethod: 'cod',
      lines: [line(1, { purchasable: false, productHandle: null })],
    }),
    returns: { policy: enabled, eligibility: { open: false, why: 'cancelled', closesAt: null, daysLeft: null }, returns: [] },
    aftercare: cover(false, [{ endsAt: '2027-12-20T18:29:59.999Z', covered: true, claimable: 0 }]),
    selfService: { cancel: { why: 'closed', mode: 'now' }, address: { why: 'closed' } },
  },
  {
    // Delivery failed, coming back: the red notice, the orange line, a failed payment pill.
    ...base,
    name: 'rto-failed-payment',
    order: order({
      shipment: 'rto',
      fulfillmentStatus: 'returned',
      payment: 'failed',
      paymentStatus: 'pending',
      tracking: {
        waybill: 'SR99',
        provider: 'shiprocket',
        trackingUrl: null,
        expectedDate: null,
        events: [],
      },
    }),
    returns: { policy: enabled, eligibility: notDelivered, returns: [] },
    aftercare: cover(false, [{ endsAt: null, covered: false, claimable: 0 }]),
  },
  {
    // Returns and warranty off: no help column, the plain returns card. Discount, a payment
    // discount, free shipping, IGST, two parcels (one on hold), a second line without picture
    // or page, nothing buyable, after a Buy again that added nothing.
    ...base,
    name: 'returns-off-parcels-igst',
    query: { reorder: 'none' },
    order: order({
      fulfillmentStatus: 'partially_fulfilled',
      discountPaise: 25000,
      discountLabel: 'WELCOME10',
      paymentAdjustmentPaise: -5000,
      paymentAdjustmentLabel: null,
      subtotalPaise: 499800,
      totalPaise: 469800,
      gst: { taxPaise: 71664, ratePercent: 18, cgstPaise: 0, sgstPaise: 0, igstPaise: 71664, interState: true },
      address: { ...address, line2: 'Near <Metro> & Park', stateCode: 'XX' },
      lines: [
        line(1, { purchasable: false }),
        line(2, { productHandle: null, imageUrl: null, purchasable: false, variantTitle: null }),
      ],
      parcels: [
        {
          id: 'p1',
          status: 'open',
          city: 'New Delhi',
          stateName: 'Delhi',
          locationName: 'Main',
          locationId: 'loc1',
          deliveryEstimate: { earliest: '2026-12-24', latest: '2026-12-26' },
          lines: [{ title: 'Claw Aquila 1', variantTitle: 'Default', quantity: 1 }],
        },
        {
          id: 'p2',
          status: 'on_hold',
          city: null,
          stateName: null,
          locationName: 'Mumbai warehouse',
          locationId: 'loc2',
          deliveryEstimate: null,
          lines: [{ title: 'Claw Aquila 2', variantTitle: 'Blue', quantity: 2 }],
        },
        {
          id: 'p3',
          status: 'cancelled',
          city: 'Pune',
          stateName: null,
          locationName: 'Pune',
          locationId: 'loc3',
          deliveryEstimate: null,
          lines: [],
        },
      ],
    }),
    returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
    aftercare: null,
  },
  {
    // Right after a return was sent: the card lists only (with the help column), says it was sent.
    ...base,
    name: 'return-sent-with-panel',
    query: { return: 'sent' },
    order: order({ shipment: 'delivered', fulfillmentStatus: 'delivered', paymentMethod: 'snapmint' }),
    returns: {
      policy: { enabled: true, exchanges: false, warranty: { enabled: false } },
      eligibility: { open: false, why: 'nothing_left', closesAt: '2026-12-31T09:12:00.000Z', daysLeft: 3 },
      returns: [],
    },
    aftercare: null,
  },
  {
    // A phone-only shopper with HTML in the name, no shipping address, no email, another time zone.
    ...base,
    name: 'phone-only-no-address-new-york',
    me: { id: 'c2', email: null, name: 'Ravi <b>&</b> "K"', phone: '+919812345678' },
    timeZone: 'America/New_York',
    order: order({
      address: null,
      email: null,
      payment: 'pending',
      paymentStatus: 'pending',
      paymentMethod: null,
      fulfillmentStatus: 'shipped',
      shipment: 'in_transit',
      gst: null,
      shippingPaise: 9900,
      paymentAdjustmentPaise: 2500,
      paymentAdjustmentLabel: 'COD <fee>',
    }),
    returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
    aftercare: null,
  },
  {
    // Shipped by hand (no courier tracking); return window over, warranty over, pending pill.
    ...base,
    name: 'window-closed-cover-ended',
    order: order({
      fulfillmentStatus: 'shipped',
      shipment: 'in_transit',
      payment: 'partly_refunded',
      paymentStatus: 'partially_refunded',
      gst: { taxPaise: 0, ratePercent: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, interState: false },
    }),
    returns: {
      policy: enabled,
      eligibility: { open: false, why: 'window_closed', closesAt: '2026-01-05T04:00:00.000Z', daysLeft: 0 },
      returns: [],
    },
    aftercare: cover(false, [
      { endsAt: '2026-06-01T18:29:59.999Z', covered: false, claimable: 1 },
      { endsAt: '2026-09-04T18:29:59.999Z', covered: false, claimable: 0 },
    ]),
  },
  {
    // Delivered by hand, no cover on any item, return open (today), points in the nav.
    ...base,
    name: 'delivered-no-tracking-no-cover',
    loyalty: { account: true },
    order: order({
      fulfillmentStatus: 'delivered',
      shipment: 'delivered',
      gst: { taxPaise: 100, ratePercent: 0, cgstPaise: 50, sgstPaise: 50, igstPaise: 100, interState: true },
    }),
    returns: {
      policy: enabled,
      eligibility: { open: true, why: 'ok', closesAt: '2027-01-01T10:00:00.000Z', daysLeft: 0 },
      returns: [],
    },
    aftercare: cover(false, [{ endsAt: null, covered: false, claimable: 1 }]),
  },
  {
    // Out for delivery with two scans: the bar's third step, the courier link, IST dates.
    ...base,
    name: 'out-for-delivery-two-scans',
    order: order({
      fulfillmentStatus: 'shipped',
      shipment: 'out_for_delivery',
      payment: 'cod',
      paymentStatus: 'pending',
      paymentMethod: 'cod',
      tracking: {
        waybill: 'XB0000123',
        provider: 'xpressbees',
        trackingUrl: 'https://xpressbees.com/t/XB0000123',
        expectedDate: null,
        events: [events[1], events[0]],
      },
    }),
    returns: { policy: { enabled: true, exchanges: false, warranty: { enabled: false } }, eligibility: notDelivered, returns: [] },
    aftercare: null,
  },
  {
    // The GST invoices app's invoice and credit note: the Documents card under Address and payment.
    ...base,
    name: 'gst-documents',
    order: order({ fulfillmentStatus: 'shipped', shipment: 'in_transit' }),
    returns: { policy: { enabled: true, exchanges: false, warranty: { enabled: false } }, eligibility: notDelivered, returns: [] },
    aftercare: null,
    links: [
      { label: 'Download invoice INV/26-27/0003', url: '/documents/d1?e=1801463182&t=abcDEF_-0123456789abcdefghijklmn' },
      { label: 'Download credit note CN/26-27/0001', url: '/documents/d2?e=1801463182&t=zyx-_9876543210ZYXWVUTSRQPONMLKJ' },
    ],
  },
]


/** A shopper's return as `orderReturnState` gives it (`returnsWithLines`), only the fields the card reads. */
const ret = (over: Json): Json => ({
  id: 'r1',
  label: 'R-12',
  kind: 'return',
  status: 'requested',
  resolution: null,
  refundAmountPaise: null,
  decisionNote: null,
  pickupMethod: null,
  pickupWaybill: null,
  requestedAt: '2026-12-20T06:30:00.000Z',
  approvedAt: null,
  rejectedAt: null,
  pickupArrangedAt: null,
  receivedAt: null,
  resolvedAt: null,
  lines: [{ returnLineId: 'rl1', title: 'Hachiware Elisa Glasspad', variantTitle: 'Default', returnQuantity: 1 }],
  ...over,
})
const delivered = { open: true, why: 'ok', closesAt: '2027-01-05T18:29:59.000Z', daysLeft: 3 }
cases.push(
  {
    // Returns turned off since: no help column, the plain card with its window line and every return so far.
    ...cases[0]!,
    name: 'returns-list-plain',
    order: order({ fulfillmentStatus: 'fulfilled', shipment: 'delivered' }),
    returns: {
      policy: returnsOff,
      eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null },
      returns: [
        ret({ id: 'r2', label: 'R-14', status: 'in_transit', approvedAt: '2026-12-21T04:00:00.000Z', pickupArrangedAt: '2026-12-21T05:00:00.000Z', pickupMethod: 'courier', pickupWaybill: 'DL998877', lines: [{ returnLineId: 'rl2', title: 'Wooting 80HE', variantTitle: 'ISO / Black', returnQuantity: 2 }] }),
        ret({ id: 'r3', label: 'R-13', status: 'resolved', resolution: 'refund', refundAmountPaise: 1299900, approvedAt: '2026-12-20T07:00:00.000Z', pickupArrangedAt: '2026-12-20T08:00:00.000Z', receivedAt: '2026-12-22T09:00:00.000Z', resolvedAt: '2026-12-22T10:00:00.000Z' }),
        ret({ id: 'r4', label: 'R-12', status: 'rejected', decisionNote: 'Used & scratched <pad>', rejectedAt: '2026-12-20T09:00:00.000Z' }),
        ret({ id: 'r5', label: 'R-11', status: 'cancelled', resolvedAt: '2026-12-19T09:00:00.000Z' }),
        ret({ id: 'r6', label: 'R-10', status: 'approved', approvedAt: '2026-12-18T09:00:00.000Z', pickupMethod: 'customer' }),
        ret({ id: 'r7', label: 'R-9', status: 'resolved', resolution: 'store_credit', refundAmountPaise: 50000, resolvedAt: '2026-12-17T09:00:00.000Z' }),
        ret({ id: 'r8', label: 'R-8', status: 'received', receivedAt: '2026-12-16T09:00:00.000Z' }),
        ret({ id: 'rto', label: 'R-7', kind: 'rto' }),
      ],
    },
    aftercare: null,
  },
  {
    // A return so far beside the help column (returns on): the card only lists, no window line.
    ...cases[0]!,
    name: 'returns-list-with-help',
    order: order({ fulfillmentStatus: 'fulfilled', shipment: 'delivered' }),
    returns: {
      policy: { enabled: true, exchanges: false, warranty: { enabled: false } },
      eligibility: delivered,
      returns: [ret({ status: 'resolved', resolution: 'exchange', resolvedAt: '2026-12-21T09:00:00.000Z' })],
    },
    aftercare: null,
  },
  {
    // Just sent: the thank-you line over the list.
    ...cases[0]!,
    name: 'returns-list-just-sent',
    query: { return: 'sent' },
    order: order({ fulfillmentStatus: 'fulfilled', shipment: 'delivered' }),
    returns: {
      policy: { enabled: true, exchanges: false, warranty: { enabled: false } },
      eligibility: { open: false, why: 'nothing_left', closesAt: '2027-01-05T18:29:59.000Z', daysLeft: 3 },
      returns: [ret({})],
    },
    aftercare: null,
  },
)

/** A long journey: seven scans, newest first ("Show all updates (7)" under the latest five). */
const longJourney = [
  { at: '2026-12-26T09:12:00.000Z', status: 'delivered', description: 'Delivered', location: 'Pune' },
  { at: '2026-12-26T03:40:00.000Z', status: 'out_for_delivery', description: 'Out for delivery' },
  { at: '2026-12-25T18:05:00.000Z', status: 'in_transit', description: 'Reached Pune hub', location: 'Pune Hub' },
  { at: '2026-12-24T11:00:00.000Z', status: 'in_transit', description: 'Left Mumbai hub', location: 'Mumbai' },
  { at: '2026-12-23T20:30:00.000Z', status: 'in_transit', description: 'Reached Mumbai hub' },
  { at: '2026-12-23T08:15:00.000Z', status: 'in_transit', description: 'Left New Delhi', location: 'New Delhi' },
  { at: '2026-12-22T06:30:00.000Z', status: 'picked_up', description: 'Picked up', location: 'New Delhi' },
]
cases.push({
  ...cases[0]!,
  name: 'tracking-seven-scans',
  order: order({
    shipment: 'delivered',
    fulfillmentStatus: 'delivered',
    tracking: { waybill: 'DL0099887766', provider: 'delhivery', trackingUrl: null, expectedDate: null, events: longJourney },
  }),
  returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
  aftercare: null,
})

// "Leave a review" (the Reviews app): a button under an item not reviewed yet, the stars under
// one already reviewed, nothing under an item it does not offer (`orderReviews`).
const reviewBase = cases.find((c) => c.name === 'delivered-return-open')!
cases.push({
  ...reviewBase,
  name: 'reviews-mixed',
  order: order({
    shipment: 'delivered',
    fulfillmentStatus: 'delivered',
    subtotalPaise: 649700,
    totalPaise: 649700,
    lines: [line(1), line(2, { variantTitle: 'Black / Large' }), line(3, { imageUrl: null })],
  }),
  reviews: {
    items: [
      { lineId: 'l1', productId: 'p1', reviewed: null },
      { lineId: 'l2', productId: 'p2', reviewed: 4 },
    ],
    maxPhotos: 5,
    knownName: 'Asha Rao',
  },
})
cases.push({
  ...reviewBase,
  name: 'reviews-all-done',
  order: order({ shipment: 'delivered', fulfillmentStatus: 'delivered', lines: [line(1)] }),
  reviews: { items: [{ lineId: 'l1', productId: 'p1', reviewed: 1 }], maxPhotos: 5, knownName: '' },
})
// The same in a Hindi market: the button, the stars' label and "You reviewed this" in Hindi
// (`accountReviewWords('hi')`); the rest of the page stays English, as React draws it.
cases.push({ ...cases.find((c) => c.name === 'reviews-mixed')!, name: 'reviews-mixed-hindi', locale: 'hi' })
cases.push({ ...cases.find((c) => c.name === 'reviews-all-done')!, name: 'reviews-all-done-hindi', locale: 'hi' })

// "Cancel order" (shop self-service): open, with its button; then already asked for (no button).
const placed = cases.find((c) => c.name === 'processing-not-delivered')!
cases.push({
  ...placed,
  name: 'cancel-open',
  selfService: { cancel: { why: 'ok', mode: 'now' }, address: { why: 'off' } },
})
cases.push({
  ...placed,
  name: 'cancel-requested',
  selfService: { cancel: { why: 'requested', mode: 'request' }, address: { why: 'requested' } },
})
cases.push({
  ...placed,
  name: 'cancel-open-returns-off',
  returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
  aftercare: null,
  selfService: { cancel: { why: 'ok', mode: 'request' }, address: { why: 'shipped' } },
})
// "Change address": with Cancel open too, then alone (its button only; the form opens client side).
cases.push({
  ...placed,
  name: 'address-and-cancel-open',
  selfService: { cancel: { why: 'ok', mode: 'now' }, address: { why: 'ok' } },
})
cases.push({
  ...placed,
  name: 'address-open',
  returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
  aftercare: null,
  selfService: { cancel: { why: 'off', mode: 'request' }, address: { why: 'ok' } },
})

// Exchanges on: the Exchange block with its window (open, ended, nothing to swap to).
const delivered2 = order({ shipment: 'delivered', fulfillmentStatus: 'delivered' })
const swapOn = { enabled: true, exchanges: true, warranty: { enabled: false } }
const returnOpen = { open: true, why: 'ok', closesAt: '2026-12-31T09:12:00.000Z', daysLeft: 3 }
cases.push({
  ...base,
  name: 'exchange-open',
  order: delivered2,
  returns: { policy: swapOn, eligibility: returnOpen, returns: [] },
  aftercare: { exchange: { why: 'ok', closesAt: '2027-01-07T09:12:00.000Z' }, cover: null, requests: [] },
  selfService: shut,
})
cases.push({
  // Every option shut: the short list, Exchange with its own icon.
  ...base,
  name: 'exchange-closed',
  order: delivered2,
  returns: { policy: swapOn, eligibility: { open: false, why: 'window_closed', closesAt: '2026-12-10T09:12:00.000Z', daysLeft: 0 }, returns: [] },
  aftercare: { exchange: { why: 'window_closed', closesAt: '2026-12-17T09:12:00.000Z' }, cover: null, requests: [] },
  selfService: shut,
})
cases.push({
  ...base,
  name: 'exchange-nothing-to-swap',
  order: delivered2,
  returns: { policy: { ...swapOn, warranty: { enabled: true } }, eligibility: returnOpen, returns: [] },
  aftercare: {
    exchange: { why: 'nothing_to_swap', closesAt: '2027-01-07T09:12:00.000Z' },
    cover: { open: true, lines: [{ endsAt: '2027-12-24T18:29:59.999Z', covered: true, claimable: 1 }] },
    requests: [],
  },
  selfService: shut,
})

/** An exchange or claim as `shopperRequests` gives it, only the fields `RequestsCard` reads. */
const request = (over: Json): Json => ({
  id: 'q1',
  number: 21,
  label: 'R-21',
  kind: 'exchange',
  status: 'requested',
  requestedAt: '2026-12-26T05:00:00.000Z',
  offer: null,
  ...over,
})
cases.push({
  // Exchanges asked for (one waiting on the shopper's answer), the parcel then sent back: the
  // page reads it as delivered. The returns card lists only (none so far: not drawn).
  ...base,
  name: 'exchange-requests-rto',
  order: order({ shipment: 'rto', fulfillmentStatus: 'returned' }),
  returns: { policy: swapOn, eligibility: { open: false, why: 'nothing_left', closesAt: '2026-12-31T09:12:00.000Z', daysLeft: 3 }, returns: [] },
  aftercare: {
    exchange: { why: 'nothing_left', closesAt: '2027-01-07T09:12:00.000Z' },
    cover: null,
    requests: [
      request({ id: 'q2', number: 22, label: 'R-22', offer: { choice: 'variant', variant: 'Large', expectedOn: null } }),
      request({ status: 'approved', requestedAt: '2026-12-25T20:00:00.000Z' }),
    ],
  },
  selfService: shut,
})
cases.push({
  // A warranty claim with returns and claims since turned off: no help column, no returns card.
  ...base,
  name: 'warranty-request-only',
  order: delivered2,
  returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
  aftercare: {
    exchange: null,
    cover: null,
    requests: [
      request({ id: 'q3', number: 31, label: 'R-31', kind: 'warranty', status: 'resolved' }),
      request({ id: 'q4', number: 30, label: 'R-30', kind: 'warranty', status: 'rejected', requestedAt: '2026-12-21T10:00:00.000Z' }),
    ],
  },
  selfService: shut,
})
cases.push({
  // A claim and a return so far, with the help column: requests, then the returns list.
  ...base,
  name: 'warranty-request-with-return',
  order: delivered2,
  returns: { policy: { enabled: true, exchanges: false, warranty: { enabled: true } }, eligibility: returnOpen, returns: [ret({ status: 'cancelled', resolvedAt: '2026-12-23T09:00:00.000Z' })] },
  aftercare: {
    exchange: null,
    cover: { open: false, lines: [{ endsAt: '2027-12-24T18:29:59.999Z', covered: true, claimable: 0 }] },
    requests: [request({ id: 'q5', number: 40, label: 'R-40', kind: 'warranty', status: 'in_transit' })],
  },
  selfService: shut,
})

// A deposit pre-order with its balance owed (`BalanceDue` under the items, its "Pay balance"
// form beside Buy again): no rules; a store that keeps the deposit (pay-by day in the store's
// zone, the next day in India); one that refunds it (pay-by day only); an order edit's balance
// (no deposit: no deadline); a balance already paid (no card).
const preorderOrder = (requestedAt: string | null, over: Json = {}) => ({
  totalPaise: 249900,
  checkoutPaidAt: '2026-12-20T18:46:00.000Z',
  status: 'open',
  balanceDuePaise: 175000,
  balancePaidAt: null,
  depositPaise: 74900,
  balanceRequestedAt: requestedAt,
  ...over,
})
const owing = {
  ...placed,
  order: order({ balanceDuePaise: 175000 }),
  selfService: { cancel: { why: 'preorder', mode: 'request' }, address: { why: 'preorder' } },
}
cases.push({ ...owing, name: 'balance-due-plain', balanceOrder: preorderOrder(null), preorder: null })
cases.push({
  ...owing,
  name: 'balance-due-keeps-deposit',
  balanceOrder: preorderOrder('2026-12-28T20:00:00.000Z'),
  preorder: { unpaidAction: 'cancel_keep', payWithinDays: 7 },
})
cases.push({
  ...owing,
  name: 'balance-due-keeps-deposit-abroad-zone',
  timeZone: 'America/New_York',
  balanceOrder: preorderOrder('2026-12-28T20:00:00.000Z'),
  preorder: { unpaidAction: 'cancel_keep', payWithinDays: 7, reminderDays: [2] },
})
cases.push({
  ...owing,
  name: 'balance-due-refunds-deposit',
  returns: { policy: returnsOff, eligibility: { open: false, why: 'disabled', closesAt: null, daysLeft: null }, returns: [] },
  aftercare: null,
  balanceOrder: preorderOrder('2026-12-29T05:00:00.000Z'),
  preorder: { unpaidAction: 'cancel_refund', payWithinDays: 10 },
})
cases.push({
  ...owing,
  name: 'balance-due-order-edit',
  order: order({ balanceDuePaise: 50000, totalPaise: 299900, lines: [line(1, { purchasable: false })] }),
  balanceOrder: preorderOrder('2026-12-29T05:00:00.000Z', { totalPaise: 299900, balanceDuePaise: 50000, depositPaise: null }),
  preorder: { unpaidAction: 'cancel_keep', payWithinDays: 5 },
})
cases.push({
  ...owing,
  name: 'balance-due-paid-meanwhile',
  balanceOrder: preorderOrder(null, { balancePaidAt: '2026-12-30T10:00:00.000Z' }),
  preorder: null,
})

const g = globalThis as { __acct?: Case; __links?: { label: string; url: string }[] }

/** The tree with every async component awaited in its place (`AccountFrame`). */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve))
  if (!isValidElement(node)) return node
  const { type, props } = node as { type: unknown; props: Record<string, unknown> }
  if (typeof type === 'function' && type.constructor.name === 'AsyncFunction') {
    return resolve(await (type as (p: unknown) => Promise<ReactNode>)(props))
  }
  if (!('children' in props)) return node
  return {
    ...node,
    props: { ...props, children: await resolve(props.children as ReactNode) },
  } as ReactNode
}

const rows = []
for (const c of cases) {
  g.__acct = c
  g.__links = c.links ?? []
  const params = Promise.resolve({ storeId: 'store', number: String(c.order.number) })
  const page = await AccountOrderPage({ params, searchParams: Promise.resolve(c.query) })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
