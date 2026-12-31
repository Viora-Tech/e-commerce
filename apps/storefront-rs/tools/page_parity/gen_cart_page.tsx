/**
 * Exact-HTML cases for the cart page once the cart has lines, and for the product page's
 * delivery date checker, as Next draws them:
 *
 * - `own/testdata/cart_cases.json`: the imported (Liquid) theme's `MainCart`, React's
 *   `renderToString` of `CartContentsView` (`apps/storefront/src/app/-s/[storeId]/cart/`) inside
 *   the store's `MoneyFormatProvider`. Each case is the Rust writer's input (`own::cart::CartPage`,
 *   the same JSON) and the HTML; `toProps` turns one into the other.
 * - `own/testdata/delivery_cases.json`: the plain product box's delivery checker
 *   (`deliveryEstimateHtml`); with `generated/main-product-delivery.css` and `-island.js`, its
 *   rules and script as Next writes them. (The Blocks theme's `BlocksDeliveryEstimate` is a case of
 *   `gen_blocks_sections.tsx`.)
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to copies of
 * packages/blocks/src (`./src/`) and apps/storefront/src (`./sf/`), with a tsconfig whose
 * `paths` name React and the workspace packages, `@/*` → `./sf/*` and stubs for the two
 * server-action modules (`@/lib/cart-actions`, `@/lib/discount-actions`, `@/lib/shipping-actions`):
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' -e 's#../../../storefront/src/#./sf/#' \
 *     <this file> > <dir>/gen-cart-page.tsx
 *   cd <dir> && bun --no-env-file gen-cart-page.tsx <cart_cases.json> <delivery_cases.json> \
 *     apps/storefront-rs/src/pages/render/generated
 *
 * Market cases (`pricing`) draw the same carts inside a market with its own pricing
 * (`MoneyFormatProvider pricing`): currencies with 0, 2 and 3 decimals and odd separators, each
 * rounding rule, adjustments, a catalog's fixed prices (with a sum the shift takes below zero),
 * rupees with an adjustment and a currency code @commerce/money does not know.
 */
import type { MarketPricing } from '@commerce/money'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import MoneyFormatProvider from '../../../../packages/blocks/src/components/money-format-provider'
import { type EmiOffersConfig, emiOfferFor } from '../../../../packages/plugin-emi/src/offer-for'
import CartContentsView from '../../../storefront/src/app/-s/[storeId]/cart/cart-contents-view'
import DeliveryEstimateWidget from '../../../storefront/src/components/product/delivery-estimate'
import {
  DELIVERY_CSS,
  DELIVERY_ISLAND,
  deliveryEstimateHtml,
} from '../../../storefront/src/lib/plain-html/main-product/delivery'
import type { PlainEmi } from '../../../storefront/src/lib/plain-html/main-product/emi'

const [cartOut, deliveryOut, generated] = process.argv.slice(2)
if (!cartOut || !deliveryOut || !generated)
  throw new Error('usage: gen-cart-page.tsx <cart_cases.json> <delivery_cases.json> <generated dir>')

/** `own::cart::PageLine`. */
type RsLine = {
  id: string
  variant: string
  handle: string
  title: string
  variantTitle: string
  imageUrl: string | null
  imageVariants: Record<string, { webp?: string }> | null
  quantity: number
  unitPaise: number
  available: number
  saleEnded: boolean
  extra: 'gift' | 'addon' | null
  listPaise: number
  /** `own::cart::LinePreorder`: a pre-order line's campaign badge, colours and note. */
  preorder?: { badge: string | null; note: string | null; badgeBackground?: string | null; badgeText?: string | null } | null
}

/** `own::cart::CartPage`. */
type RsCart = {
  lines: RsLine[]
  subtotalPaise: number
  collections: string
  skipped: { titles: string[]; more: number } | null
  discount: {
    label: string
    code: string | null
    amountPaise: number
    freeShipping: boolean
    codeRejected: string | null
    breaks?: Record<string, { items: number; percent: number | null; savedPaise: number; groupSavedPaise: number }>
    nudge?: { needed: number; product: string | null; percent: number | null; amountPaise: number; giftNeeded?: number | null } | null
  } | null
  totalPaise: number
  shippingLabel: string
  freeShippingPaise: number | null
  orderNote: boolean
  upi: { totalPaise: number; savePaise: number } | null
  paymentLabels: string[]
  abroad: boolean
  priceNote: string
  moneyFormat: string | null
  /** The page's market pricing (`own::cart::CartPage.pricing`); none for rupees. */
  pricing?: MarketPricing | null
}

/** The app's config a `PlainEmi` stands for (`plainEmiOf` read backwards). */
function configOf(e: PlainEmi): EmiOffersConfig {
  return {
    minPricePaise: e.min,
    providers: e.p.map((x) => {
      if (x.id === 'razorpay') {
        return {
          id: 'razorpay' as const,
          razorpayKeyId: x.key,
          minPaise: x.min,
          banks: x.banks
            ? x.banks.map(([code, minAmountPaise, plans]) => ({
                code,
                minAmountPaise,
                plans: plans.map(([months, ratePct]) => ({ months, ratePct })),
              }))
            : null,
        }
      }
      if (x.id === 'snapmint') {
        return {
          id: 'snapmint' as const,
          minPaise: x.min,
          fee: x.fee,
          terms: x.terms
            ? x.terms.map(([months, downPaymentPercent, instalmentPercent, minRupees, maxRupees]) => ({
                months,
                downPaymentPercent,
                instalmentPercent,
                minRupees,
                maxRupees,
              }))
            : null,
        }
      }
      if (x.id === 'velocity') {
        return {
          id: 'velocity' as const,
          parts: (x.parts ?? 3) as 3 | 4 | 6,
          minPaise: x.min,
          maxPaise: x.max,
          fee: x.fee,
        }
      }
      return { id: 'cashfree' as const }
    }),
    display: {
      noCostMonths: e.d.noCostMonths,
      offersText: e.d.offersText,
      securedBy: e.d.securedBy,
      showDownPayment: e.d.showDownPayment,
      cardKinds: { credit: e.d.credit, debit: e.d.debit },
      laterAtPayment: e.d.laterAtPayment,
    },
  }
}

/** `CartContentsView`'s props; `emi` is `emiOfferFor` of the app's config at the cart's total. */
function toProps(c: RsCart, emi: PlainEmi | null = null) {
  return {
    lines: c.lines.map((l) => ({
      id: l.id,
      variantId: l.variant,
      productId: 'p',
      productHandle: l.handle,
      productTitle: l.title,
      variantTitle: l.variantTitle,
      quantity: l.quantity,
      unitPricePaise: l.unitPaise,
      linePaise: l.quantity * l.unitPaise,
      available: l.available,
      imageUrl: l.imageUrl,
      imageVariants: l.imageVariants ?? undefined,
      giftCard: false,
      requiresShipping: true,
      preorder: Boolean(l.preorder),
      preorderNote: l.preorder?.note ?? null,
      preorderBadge: l.preorder?.badge ?? null,
      preorderColours: l.preorder?.badge
        ? {
            buttonBackground: null,
            buttonText: null,
            badgeBackground: l.preorder.badgeBackground ?? null,
            badgeText: l.preorder.badgeText ?? null,
          }
        : null,
      saleEndedFromPaise: l.saleEnded ? l.unitPaise - 100 : null,
      ...(l.extra ? { dealExtra: { kind: l.extra, dealId: 'd' }, listPricePaise: l.listPaise } : {}),
    })),
    subtotalPaise: c.subtotalPaise,
    collectionsHref: c.collections,
    reorderSkipped: c.skipped ?? undefined,
    discount: c.discount,
    totalPaise: c.totalPaise,
    shippingLabel: c.shippingLabel,
    freeShippingPaise: c.freeShippingPaise,
    orderNote: c.orderNote,
    upi: c.upi,
    emi: emi ? emiOfferFor(configOf(emi), c.totalPaise) : null,
    paymentLabels: c.paymentLabels,
    abroad: c.abroad,
    priceChangedNote: c.priceNote,
  }
}

const line = (n: number, over: Partial<RsLine> = {}): RsLine => ({
  id: `0190a1b2-0000-7000-8000-00000000000${n}`,
  variant: `0190a1b2-1111-7000-8000-00000000000${n}`,
  handle: `glasspad-${n}`,
  title: `Glasspad ${n}`,
  variantTitle: 'Black / L',
  imageUrl: `https://cdn.example.com/p/${n}.png`,
  imageVariants: { '320': { webp: `https://cdn.example.com/p/${n}-320.webp` }, '640': { webp: `https://cdn.example.com/p/${n}-640.webp` } },
  quantity: 1,
  unitPaise: 349900,
  available: 5,
  saleEnded: false,
  extra: null,
  listPaise: 349900,
  ...over,
})

const base = (over: Partial<RsCart>): RsCart => {
  const lines = over.lines ?? [line(1)]
  const subtotal = lines.reduce((n, l) => n + l.quantity * l.unitPaise, 0)
  return {
    lines,
    subtotalPaise: subtotal,
    collections: '/collections',
    skipped: null,
    discount: null,
    totalPaise: subtotal,
    shippingLabel: 'Calculated at checkout',
    freeShippingPaise: null,
    orderNote: false,
    upi: null,
    paymentLabels: ['UPI', 'Cards', 'Cash on delivery'],
    abroad: false,
    priceNote: 'The price of this item has changed since you added it.',
    moneyFormat: null,
    ...over,
  }
}

const CASES: RsCart[] = [
  base({}),
  base({ freeShippingPaise: 499900, upi: { totalPaise: 342900, savePaise: 7000 } }),
  base({
    lines: [line(1, { quantity: 2 }), line(2, { variantTitle: 'Default', imageUrl: null, imageVariants: null, quantity: 5, available: 5 })],
    discount: {
      label: 'GLIDE10',
      code: 'GLIDE10',
      amountPaise: 69980,
      freeShipping: true,
      codeRejected: null,
      breaks: { '0190a1b2-0000-7000-8000-000000000001': { items: 2, percent: 10, savedPaise: 69980, groupSavedPaise: 69980 } },
      nudge: { needed: 1, product: 'Glasspad 1', percent: 15, amountPaise: 157455, giftNeeded: null },
    },
    totalPaise: 2029420,
    shippingLabel: 'Free',
    orderNote: true,
  }),
  base({
    lines: [
      line(1, { quantity: 3, saleEnded: true }),
      line(2, { extra: 'gift', unitPaise: 0, listPaise: 99900 }),
      line(3, { extra: 'addon', unitPaise: 79900, listPaise: 99900, quantity: 2 }),
      line(4, { extra: 'addon', unitPaise: 99900, listPaise: 99900 }),
    ],
    discount: {
      label: 'Buy more, save more',
      code: null,
      amountPaise: 104970,
      freeShipping: false,
      codeRejected: null,
      breaks: { '0190a1b2-0000-7000-8000-000000000001': { items: 3, percent: null, savedPaise: 104970, groupSavedPaise: 104970 } },
      nudge: { needed: 1, product: null, percent: null, amountPaise: 50000, giftNeeded: 2 },
    },
    totalPaise: 1203530,
    freeShippingPaise: 999900,
    moneyFormat: 'Rs. {{amount}}',
  }),
  base({
    discount: { label: '', code: null, amountPaise: 0, freeShipping: false, codeRejected: 'min_subtotal', nudge: null },
    skipped: { titles: ['Wraith "Pro" & <Mini>', "Kunai's pad"], more: 2 },
    abroad: true,
    paymentLabels: ['Cards', 'UPI for Indian addresses'],
    priceNote: 'आपके जोड़ने के बाद इस सामान की कीमत बदल गई है।',
    lines: [line(1, { saleEnded: true, title: 'Pad & "Mouse" <x>', handle: 'pad-x', imageUrl: 'https://cdn.example.com/a.png?w=1&h=2', imageVariants: null })],
  }),
  base({
    discount: { label: '', code: null, amountPaise: 0, freeShipping: false, codeRejected: null, nudge: { needed: 0, product: null, percent: null, amountPaise: 0, giftNeeded: 1 } },
    lines: [line(1, { available: 999, quantity: 1, imageVariants: { '1280': { webp: 'https://cdn.example.com/big.webp' } } })],
    freeShippingPaise: 100000,
    totalPaise: 349900,
    shippingLabel: 'Free',
  }),
  base({
    skipped: { titles: ['Only one'], more: 0 },
    discount: { label: 'FREESHIP', code: 'FREESHIP', amountPaise: 0, freeShipping: true, codeRejected: null },
    lines: [line(1, { quantity: 2, available: 1 }), line(2, { quantity: 1, available: 0 })],
    moneyFormat: '₹{{amount_no_decimals}}',
    shippingLabel: 'Free',
  }),
  base({
    discount: { label: 'Glide 12.5', code: 'HALF', amountPaise: 43737, freeShipping: false, codeRejected: null, breaks: { '0190a1b2-0000-7000-8000-000000000001': { items: 4, percent: 12.5, savedPaise: 43737, groupSavedPaise: 87475 } }, nudge: { needed: 2, product: 'Glasspad 1', percent: 12.5, amountPaise: 87475 } },
    totalPaise: 306163,
    upi: { totalPaise: 300000, savePaise: 6163 },
    freeShippingPaise: 0,
  }),
  // Pre-order lines (`getCart`'s badge, colours and note): campaign words with both, one or no
  // colours, the plain badge, a note with markup, no note, beside an ordinary line.
  base({
    lines: [
      line(1, { preorder: { badge: null, note: 'Ships by 15 January 2027.' } }),
      line(2, { preorder: { badge: 'Early bird', note: 'Ships <soon> & "fast"', badgeBackground: '#ff0', badgeText: '#112233' } }),
      line(3, { preorder: { badge: 'Batch 2', note: null, badgeBackground: '#abcdef' } }),
      line(4, { preorder: { badge: 'Batch 3', note: null, badgeText: '#000' }, saleEnded: true }),
      line(5),
    ],
  }),
  base({
    lines: [line(1, { quantity: 2, preorder: { badge: 'Launch', note: 'Ships in March 2027', badgeBackground: null, badgeText: null } })],
    discount: {
      label: 'GLIDE10',
      code: 'GLIDE10',
      amountPaise: 69980,
      freeShipping: false,
      codeRejected: null,
      breaks: { '0190a1b2-0000-7000-8000-000000000001': { items: 2, percent: 10, savedPaise: 69980, groupSavedPaise: 69980 } },
    },
    totalPaise: 629820,
  }),
  // Markets without their own currency: a subfolder market in rupees (the way back stays under
  // `/in-hi`), and a shopper abroad (`/np`: no UPI, no free shipping hint, the abroad ways to pay).
  base({ collections: '/in-hi/collections', freeShippingPaise: 499900, upi: { totalPaise: 342900, savePaise: 7000 } }),
  base({
    collections: '/np/collections',
    abroad: true,
    paymentLabels: ['Cards', 'UPI for Indian addresses'],
    lines: [line(1, { quantity: 2 }), line(2, { preorder: { badge: null, note: 'Ships in March 2027' } })],
  }),
]

// The EMI line under the total (the same provider mixes as the Blocks cases), at totals around
// the app's and the providers' minimums and Snapmint's plan ranges.
const emiD = (o: Partial<PlainEmi['d']> = {}): PlainEmi['d'] => ({
  offersText: null,
  securedBy: true,
  showDownPayment: true,
  laterAtPayment: false,
  noCostMonths: [],
  credit: true,
  debit: true,
  ...o,
})
const SNAP: PlainEmi['p'][number] = {
  id: 'snapmint',
  min: 150000,
  fee: false,
  terms: [
    [3, 25, 25, 1500, 200000],
    [6, 0, 17.5, 1000, 200000],
    [9, 10, 10.25, 5000, 150000],
  ],
}
const RZP: PlainEmi['p'][number] = {
  id: 'razorpay',
  min: 300000,
  key: 'rzp_live_ABCDEF123',
  banks: [
    ['YESB', 0, [[3, 16], [6, 16], [9, 16]]],
    ['HDFC', 300000, [[3, 15], [6, 15], [12, 15.5]]],
    ['HDFC_DC', 500000, [[3, 14], [6, 14]]],
    ['ICIC', 0, [[3, 13.5], [6, 0]]],
    ['KKBK', 250000, [[3, 15.99]]],
  ],
}
const VEL: PlainEmi['p'][number] = {
  id: 'velocity',
  parts: 3,
  min: 200000,
  max: 5000000,
  fee: false,
}
const CF: PlainEmi['p'][number] = { id: 'cashfree', parts: null, min: null, max: null, fee: false }
const emiOf = (p: PlainEmi['p'], d = emiD(), min = 100000): PlainEmi => ({ t: '', min, p, d })
const EMIS: [string, PlainEmi][] = [
  ['snapmint', emiOf([SNAP])],
  ['snapmint-estimate', emiOf([{ ...SNAP, terms: null }])],
  ['snapmint-fee', emiOf([{ ...SNAP, fee: true }])],
  ['razorpay', emiOf([RZP])],
  ['razorpay-no-cost', emiOf([RZP], emiD({ noCostMonths: [3, 6], debit: false }))],
  ['razorpay-estimate-no-cost', emiOf([{ ...RZP, banks: null }], emiD({ noCostMonths: [6] }))],
  [
    'razorpay-estimate+snapmint-estimate',
    emiOf([
      { ...RZP, banks: null },
      { ...SNAP, terms: null },
    ]),
  ],
  ['velocity', emiOf([VEL])],
  ['velocity-fee+cashfree', emiOf([{ ...VEL, fee: true, parts: 4 }, CF])],
  ['cashfree', emiOf([CF], emiD(), 0)],
  ['all', emiOf([RZP, SNAP, VEL, CF])],
]
const EMI_TOTALS = [99900, 100000, 150000, 199900, 300000, 649900, 4999999, 25000000]
const EMI_CASES: [RsCart, PlainEmi][] = []
for (const [, emi] of EMIS) {
  for (const total of EMI_TOTALS) {
    EMI_CASES.push([
      base({ lines: [line(1, { unitPaise: total, listPaise: total })], upi: { totalPaise: total - 5000, savePaise: 5000 }, orderNote: true }),
      emi,
    ])
  }
}
// A discount lowers the total the line is worked out on.
EMI_CASES.push([
  base({
    lines: [line(1, { unitPaise: 160000, listPaise: 160000 })],
    discount: { label: 'TEN', code: 'TEN', amountPaise: 16000, freeShipping: false, codeRejected: null },
    totalPaise: 144000,
  }),
  emiOf([SNAP]),
])

// Markets with their own pricing: each cart above in each, then a few EMI carts (the EMI line
// stays in rupees) and a cart whose fixed prices pull the total's shift below zero.
const v = (n: number) => `0190a1b2-1111-7000-8000-00000000000${n}`
const PRICINGS: MarketPricing[] = [
  { currency: 'AED', rate: 0.04412, adjustmentBp: 0, rounding: 'none' },
  { currency: 'USD', rate: 0.01198, adjustmentBp: 500, rounding: 'x99' },
  { currency: 'JPY', rate: 1.7731, adjustmentBp: 0, rounding: 'whole' },
  { currency: 'JPY', rate: 1.7731, adjustmentBp: 250, rounding: 'x99' },
  { currency: 'KWD', rate: 0.003689, adjustmentBp: -150, rounding: 'none' },
  { currency: 'BHD', rate: 0.004511, adjustmentBp: 0, rounding: 'x99' },
  { currency: 'EUR', rate: 0.01102, adjustmentBp: -250, rounding: 'whole' },
  { currency: 'CHF', rate: 0.0105, adjustmentBp: 0, rounding: 'none' },
  { currency: 'ZAR', rate: 0.2154, adjustmentBp: 1200, rounding: 'none' },
  { currency: 'GBP', rate: 0.00945, adjustmentBp: 0, rounding: 'none', fixedMinor: { [v(1)]: 3499 }, compareAtFixedMinor: { [v(1)]: 3999 }, hideCompareAt: true },
  { currency: 'USD', rate: 0.01198, adjustmentBp: 0, rounding: 'x99', fixedMinor: { [v(2)]: 1500, [v(3)]: 899, [v(5)]: 4250 } },
  { currency: 'INR', rate: 1, adjustmentBp: 1000, rounding: 'none' },
  { currency: 'XYZ', rate: 2, adjustmentBp: 0, rounding: 'none' },
]
const MARKET_CASES: RsCart[] = PRICINGS.flatMap((pricing) => CASES.map((c) => ({ ...c, pricing })))
MARKET_CASES.push(
  base({
    lines: [line(1, { quantity: 2 }), line(2)],
    discount: { label: 'BIG', code: 'BIG', amountPaise: 900000, freeShipping: false, codeRejected: null },
    totalPaise: 149700,
    freeShippingPaise: 499900,
    upi: { totalPaise: 146700, savePaise: 3000 },
    pricing: { currency: 'GBP', rate: 0.00945, adjustmentBp: 0, rounding: 'none', fixedMinor: { [v(1)]: 100 } },
  }),
)
const MARKET_EMI: [RsCart, PlainEmi][] = [199900, 649900].flatMap((total) =>
  [PRICINGS[0], PRICINGS[2], PRICINGS[9]].map((pricing): [RsCart, PlainEmi] => [
    base({ lines: [line(1, { unitPaise: total, listPaise: total })], upi: { totalPaise: total - 5000, savePaise: 5000 }, pricing }),
    emiOf([RZP, SNAP, VEL, CF]),
  ]),
)

const draw = (c: RsCart, emi: PlainEmi | null) =>
  renderToString(
    createElement(
      MoneyFormatProvider,
      { format: c.moneyFormat, pricing: c.pricing ?? null },
      createElement(CartContentsView, toProps(c, emi) as never),
    ),
  )
const cartCases = [
  ...CASES.map((c) => ({ input: c, html: draw(c, null) })),
  ...EMI_CASES.map(([c, emi]) => ({ input: c, emi, html: draw(c, emi) })),
  ...MARKET_CASES.map((c) => ({ input: c, html: draw(c, null) })),
  ...MARKET_EMI.map(([c, emi]) => ({ input: c, emi, html: draw(c, emi) })),
]
writeFileSync(cartOut, `${JSON.stringify(cartCases, null, 1)}\n`)

// The delivery checker: the plain box's widget for each heading, its rules and its script.
// The plain writer's default must be React's `DeliveryEstimateWidget` before a check, byte for byte.
const reactWidget = renderToString(createElement(DeliveryEstimateWidget))
if (reactWidget !== deliveryEstimateHtml()) throw new Error(`plain delivery widget differs from React's:\n${reactWidget}\n${deliveryEstimateHtml()}`)
const plainHeadings = ['Check delivery', '', '  Deliver to <b>"you"</b> & co  ']
const deliveryCases = plainHeadings.map((h) => ({ heading: h, html: deliveryEstimateHtml(h) }))
writeFileSync(deliveryOut, `${JSON.stringify(deliveryCases, null, 1)}\n`)
writeFileSync(join(generated, 'main-product-delivery.css'), DELIVERY_CSS)
writeFileSync(join(generated, 'main-product-delivery-island.js'), DELIVERY_ISLAND)
console.log({ cart: cartCases.length, delivery: deliveryCases.length })
