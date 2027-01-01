/**
 * Exact-HTML cases for the order confirmation page (`/checkout/thank-you/<n>`) on a Blocks theme
 * (Rust `render/thank_you/`): React's own `ThankYouTemplate` (`components/checkout/thank-you.tsx`)
 * with the props `app/-s/[storeId]/checkout/thank-you/[number]/page.tsx` gives it, drawn with
 * `renderToString`. That is what the storefront layout's `<main>` holds on the page (the pixel
 * components draw nothing; `PageStyles` hoists into the head).
 *
 * Each case is the page's inputs as the database gives them: the order row, its lines, its
 * payment rows, the gift cards' last characters, the variant pictures, the checkout look
 * (`storeCheckoutLook` + `withThemeLogo`), the delivery address, the latest shipment, the parcels
 * (`orderParcelsView`) and whether the signed-in shopper owns the order. The props are derived
 * here as the page derives them (latest attempt, store credit, track link, `shopperParcels`);
 * Rust derives the same from the same rows and must write the same bytes.
 *
 * Only the states Rust draws are cases: settled orders (paid, cash on delivery, ended). Anything
 * with a server-action form, a client island or an app's card is handed back to Next
 * (`thank_you::hand_back`, tested on its own in Rust).
 *
 * Bun finds React from the importing file's folder, so run a copy next to a copy of
 * apps/storefront/src (`./sf/`) with the stubs in `thank_you_stubs/` (see its setup.sh):
 *
 *   thank_you_stubs/setup.sh <dir> && cd <dir> && bun --no-env-file gen-thank-you.tsx <thank_you_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import ThankYouTemplate from '../../../storefront/src/components/checkout/thank-you'
import { shopperParcels } from '../../../storefront/src/lib/parcels'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_thank_you.tsx <thank_you_cases.json>')

type Row = Record<string, unknown>
type Pay = {
  id: string
  provider: string
  status: string
  purpose: string
  attempt: number
  amountPaise: number
  checkoutSession: unknown
  error: string | null
  providerPaymentId: string | null
}
type Case = {
  name: string
  order: Row
  lines: Row[]
  payments: Pay[]
  cards: { id: string; last: string }[]
  images: Record<string, string>
  look: Row
  shipTo: Row | null
  shipment: { status: string; trackingUrl: string | null } | null
  parcels: Row[]
  owned: boolean
  /** The GST invoices app's signed downloads (`getRegistries().orderLinks`), as the page gets them. */
  links?: { label: string; url: string }[]
  /** `?wait=1`: back from the gateway's page, paid there. */
  paidAtGateway?: boolean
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
const look = {
  branding,
  storeName: 'Waimers & Co',
  logoUrl: 'https://cdn.shop.in/logo.png',
  logoDarkUrl: null,
  contactPhone: null,
}

function order(over: Row): Row {
  return {
    id: 'o-1',
    number: 2441,
    draftNumber: null,
    status: 'open',
    draftSource: null,
    draftExpiredAt: null,
    paymentMethod: 'razorpay',
    paymentStatus: 'paid',
    fulfillmentStatus: 'unfulfilled',
    checkoutPaidAt: '2026-12-31T10:00:00.000Z',
    deliveredAt: null,
    email: 'asha@shop.in',
    phone: '+919876543210',
    subtotalPaise: 499800,
    discountPaise: 0,
    discountCode: null,
    discountLabel: null,
    shippingPaise: 0,
    shippingRateName: 'Standard',
    paymentAdjustmentPaise: 0,
    paymentAdjustmentLabel: null,
    taxPaise: 76241,
    totalPaise: 499800,
    isTest: false,
    ...over,
  }
}

function line(over: Row): Row {
  return {
    id: 'l-1',
    title: 'Claw Aquila "Pro" & pad',
    variantTitle: 'Black',
    variantId: 'v-1',
    quantity: 1,
    unitPricePaise: 249900,
    preorder: false,
    preorderNote: null,
    giftCard: false,
    ...over,
  }
}

function pay(over: Partial<Pay>): Pay {
  return {
    id: 'p-1',
    provider: 'razorpay',
    status: 'captured',
    purpose: 'order',
    attempt: 1,
    amountPaise: 499800,
    checkoutSession: null,
    error: null,
    providerPaymentId: null,
    ...over,
  }
}

const shipTo = {
  name: 'Asha Rao',
  line1: '12 MG Road',
  line2: 'Flat 4B',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560001',
  country: 'IN',
  phone: '+919876543210',
}

function parcel(over: Row): Row {
  return {
    id: 'f-1',
    position: 1,
    status: 'open',
    needsTransfer: false,
    locationId: 'loc-1',
    locationName: 'Main warehouse',
    city: 'New Delhi',
    stateCode: 'DL',
    stateName: 'Delhi',
    gstin: null,
    totalPaise: null,
    deliveryEstimate: { earliest: '2027-01-04', latest: '2027-01-06' },
    lines: [
      {
        orderLineId: 'l-1',
        title: 'Claw Aquila "Pro" & pad',
        variantTitle: 'Black',
        quantity: 1,
        fulfilledQuantity: 0,
      },
    ],
    ...over,
  }
}

const cases: Case[] = [
  {
    name: 'paid-online-signed-in',
    order: order({ discountPaise: 50000, discountCode: 'NEWYEAR10', subtotalPaise: 549800 }),
    lines: [
      line({}),
      line({
        id: 'l-2',
        title: 'Wooting 60HE',
        variantTitle: 'Default',
        variantId: 'v-2',
        quantity: 2,
        unitPricePaise: 149950,
      }),
    ],
    payments: [pay({})],
    cards: [],
    images: { 'v-1': 'https://cdn.shop.in/p/1.jpg?w=200' },
    look,
    shipTo,
    shipment: null,
    parcels: [parcel({})],
    owned: true,
  },
  {
    name: 'cod-pending-verification',
    order: order({
      number: 2442,
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      checkoutPaidAt: null,
      email: null,
      shippingRateName: null,
      paymentAdjustmentPaise: 4900,
      paymentAdjustmentLabel: null,
      totalPaise: 504700,
      taxPaise: 0,
    }),
    lines: [line({ quantity: 2 })],
    payments: [pay({ provider: 'cod', status: 'pending', amountPaise: 504700 })],
    cards: [],
    images: {},
    look: { ...look, logoUrl: null, contactPhone: '98765 43210' },
    shipTo: { ...shipTo, line2: null },
    shipment: null,
    parcels: [parcel({ deliveryEstimate: null })],
    owned: false,
  },
  {
    name: 'preorder-shipped-two-parcels',
    order: order({
      number: 2443,
      fulfillmentStatus: 'partially_fulfilled',
      shippingPaise: 9900,
      totalPaise: 509700,
      paymentAdjustmentPaise: -2500,
      paymentAdjustmentLabel: 'UPI discount',
    }),
    lines: [
      line({}),
      line({
        id: 'l-2',
        title: 'Hitscan Hyperlight',
        variantTitle: 'White / Large',
        variantId: 'v-3',
        preorder: true,
        preorderNote: 'Ships in the week of 20 Jan.\nWe will tell you when it leaves.',
      }),
    ],
    payments: [pay({ amountPaise: 509700 })],
    cards: [],
    images: { 'v-1': 'https://cdn.shop.in/p/1.jpg', 'v-3': 'https://cdn.shop.in/p/3.jpg' },
    look: { ...look, logoDarkUrl: 'https://cdn.shop.in/logo-dark.png' },
    shipTo,
    shipment: { status: 'in_transit', trackingUrl: 'https://track.example.in/AWB123?x=1&y=2' },
    parcels: [
      parcel({}),
      parcel({
        id: 'f-2',
        position: 2,
        status: 'on_hold',
        locationId: 'loc-2',
        locationName: 'Mumbai hub',
        city: null,
        stateName: null,
        deliveryEstimate: null,
        lines: [
          {
            orderLineId: 'l-2',
            title: 'Hitscan Hyperlight',
            variantTitle: 'White / Large',
            quantity: 1,
            fulfilledQuantity: 0,
          },
        ],
      }),
    ],
    owned: true,
  },
  {
    name: 'partial-store-credit-and-gift-card',
    order: order({ number: 2444, totalPaise: 499800 }),
    lines: [line({ quantity: 2 })],
    payments: [
      pay({ id: 'p-sc', provider: 'store_credit', status: 'captured', amountPaise: 50000 }),
      pay({
        id: 'p-gc',
        provider: 'gift_card',
        status: 'captured',
        amountPaise: 100000,
        providerPaymentId: 'g-1',
      }),
      pay({ id: 'p-old', status: 'failed', amountPaise: 349800 }),
      pay({ id: 'p-new', attempt: 2, amountPaise: 349800 }),
      pay({ id: 'p-sc-gone', provider: 'store_credit', status: 'cancelled', amountPaise: 7000 }),
    ],
    cards: [{ id: 'g-1', last: 'Q7XZ' }],
    images: {},
    look: { ...look, contactPhone: '+44 20 7946 0958', storeName: '' },
    shipTo,
    shipment: { status: 'delivered', trackingUrl: null },
    parcels: [parcel({})],
    owned: true,
  },
  {
    name: 'signed-out-order-cookie',
    order: order({ number: 2445, email: 'guest@shop.in', fulfillmentStatus: 'fulfilled' }),
    lines: [line({})],
    payments: [pay({ provider: 'snapmint', amountPaise: 499800 })],
    cards: [],
    images: { 'v-1': 'https://cdn.shop.in/p/1.jpg' },
    look,
    shipTo,
    shipment: { status: 'created', trackingUrl: null },
    parcels: [],
    owned: false,
  },
  {
    name: 'cancelled-details-in-full',
    order: order({
      number: 2446,
      status: 'cancelled',
      paymentStatus: 'refunded',
      shippingPaise: 9900,
      shippingRateName: 'Express',
    }),
    lines: [line({})],
    payments: [pay({ status: 'refunded' })],
    cards: [],
    images: {},
    look,
    shipTo: { ...shipTo, stateCode: 'ZZ' },
    shipment: null,
    parcels: [parcel({ status: 'cancelled' })],
    owned: true,
  },
  {
    name: 'gift-card-bought',
    order: order({ number: 2447, shippingRateName: null, taxPaise: 0 }),
    lines: [line({ title: 'Gift card', variantTitle: '₹1,000', variantId: null, giftCard: true })],
    payments: [pay({})],
    cards: [],
    images: {},
    look,
    shipTo: null,
    shipment: null,
    parcels: [],
    owned: false,
  },
  {
    name: 'all-store-credit',
    order: order({ number: 2448, paymentMethod: 'store_credit' }),
    lines: [line({})],
    payments: [pay({ provider: 'store_credit', status: 'pending' })],
    cards: [],
    images: {},
    look,
    shipTo,
    shipment: null,
    parcels: [parcel({})],
    owned: true,
  },
  {
    name: 'gst-invoice-and-credit-note-links',
    order: order({ number: 2449, status: 'completed', fulfillmentStatus: 'delivered', deliveredAt: '2027-01-01T10:00:00.000Z' }),
    lines: [line({})],
    payments: [pay({})],
    cards: [],
    images: {},
    look,
    shipTo,
    shipment: { status: 'delivered', trackingUrl: 'https://track.example/awb?id=1&x=2' },
    parcels: [parcel({})],
    owned: true,
    links: [
      { label: 'Download invoice INV/26-27/0001', url: '/documents/d-1?e=1790000000&t=abc_DEF-123' },
      { label: 'Download credit note', url: '/documents/d-2?e=1790000000&t=x&y' },
    ],
  },
  {
    name: 'confirming-no-session',
    order: order({ number: 2450, checkoutPaidAt: null, paymentStatus: 'unpaid', paymentMethod: 'decentro', cartId: 'c-1' }),
    lines: [line({})],
    payments: [pay({ status: 'pending', provider: 'decentro', amountPaise: 449800 })],
    cards: [],
    images: {},
    look: { ...look, contactPhone: '98765 43210' },
    shipTo,
    shipment: null,
    parcels: [parcel({})],
    owned: false,
  },
  {
    name: 'confirming-back-from-gateway',
    order: order({ number: 2451, checkoutPaidAt: null, paymentStatus: 'unpaid' }),
    lines: [line({})],
    payments: [
      pay({ status: 'authorized', checkoutSession: { kind: 'client', provider: 'razorpay', options: {} } }),
    ],
    cards: [],
    images: {},
    look,
    shipTo,
    shipment: null,
    parcels: [parcel({})],
    owned: true,
    paidAtGateway: true,
  },
]

/** The page's latest attempt: newest first by attempt, then id. */
const newest = (a: Pay, b: Pay) => b.attempt - a.attempt || (b.id > a.id ? 1 : -1)

const rows = cases.map((c) => {
  const o = c.order as Record<string, unknown> & { number: number; status: string }
  const pays = c.payments
  const giftCards = pays
    .filter((p) => p.provider === 'gift_card')
    .map((p) => ({
      id: p.id,
      last: c.cards.find((g) => g.id === p.providerPaymentId)?.last ?? '',
      amountPaise: p.amountPaise,
    }))
  const storeCreditPaise = pays
    .filter(
      (p) =>
        p.provider === 'store_credit' &&
        (p.status === 'pending' || p.status === 'captured' || p.status === 'refunded'),
    )
    .reduce((sum, p) => sum + p.amountPaise, 0)
  const current = pays
    .filter((p) => p.provider !== 'gift_card' && p.provider !== 'store_credit')
    .filter((p) => p.purpose === 'order')
    .sort(newest)[0]
  const isDraft = o.status === 'draft'
  const track = c.shipment?.trackingUrl
    ? { href: c.shipment.trackingUrl, external: true }
    : c.owned && !isDraft
      ? { href: `/account/orders/${o.number}`, external: false }
      : null
  // biome-ignore lint/suspicious/noExplicitAny: the case rows stand in for the drizzle rows.
  const anyRow = (v: unknown) => v as any
  const parcels = shopperParcels(anyRow(c.parcels))
  const html = renderToString(
    <ThankYouTemplate
      viewToken="unused"
      order={anyRow(o)}
      lines={anyRow(c.lines)}
      payment={anyRow(current)}
      giftCards={giftCards}
      storeCreditPaise={storeCreditPaise}
      links={c.links ?? []}
      payPath="/unused"
      canPayOnline={false}
      codPayOnline={false}
      another={null}
      paidAtGateway={c.paidAtGateway ?? false}
      checkedOutAgain={false}
      extra={<></>}
      look={anyRow(c.look)}
      images={c.images}
      shipTo={anyRow(c.shipTo)}
      parcels={parcels}
      shipmentStatus={c.shipment?.status ?? null}
      track={track}
      balance={null}
    />,
  )
  return { ...c, html }
})
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
