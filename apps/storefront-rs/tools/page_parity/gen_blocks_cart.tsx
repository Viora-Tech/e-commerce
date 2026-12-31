/**
 * Exact-HTML cases for the Blocks theme's cart page once the cart has lines (Rust
 * `blocks/cart.rs`): the store's cart template and single cart blocks, each over a cart given as
 * the Rust loader's `own::cart::CartPage` JSON. `toView` turns it into `BlocksCartView` the way
 * `blocksCartView` (apps/storefront/src/lib/blocks-cart-view.ts) does, the discount field is the
 * route's `DiscountCodeField`, and the HTML is React's `renderToString` of `renderBlock` (after
 * Puck's `resolveAllData`) inside the store's `MoneyFormatProvider`.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to copies of
 * packages/blocks/src (`./src/`) and apps/storefront/src (`./sf/`), with a tsconfig whose
 * `paths` name React, Puck and the workspace packages, `@/*` → `./sf/*` and stubs for the
 * server-action modules (`@/lib/cart-actions`, `@/lib/discount-actions`), as for
 * `gen_cart_page.tsx`:
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' -e 's#../../../storefront/src/#./sf/#' \
 *     -e 's#../../../../packages/plugin-emi/#<repo>/packages/plugin-emi/#' \
 *     <this file> > <dir>/gen-blocks-cart.tsx
 *   cd <dir> && bun --no-env-file gen-blocks-cart.tsx <blocks_cart_cases.json> <cart..json>
 *
 * `<cart..json>` is the Blocks theme's cart template (`theme_template.sections`, read-only).
 *
 * EMI cases (`emi-*`) carry the EMI app's data as the plain box's `PlainEmi` (`meta.emi`, what
 * Rust's `emi::cart_config` gives); the view's `emi` is `emiOfferFor` of the config it stands
 * for at the cart's total, as `blocksCartView` does with `storeKeptEmi`. Static plans only: no
 * provider is ever called.
 *
 * Market cases (`market-*`) draw the carts inside a market with its own pricing
 * (`MoneyFormatProvider pricing`), as `gen_cart_page.tsx` does: the store's template for the
 * carts with every kind of amount in each pricing, and the summary with all its parts and the
 * phone bar for every cart in a few pricings.
 */
import type { MarketPricing } from '@commerce/money'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolveAllData } from '@puckeditor/core'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import MoneyFormatProvider from '../../../../packages/blocks/src/components/money-format-provider'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'
import { type EmiOffersConfig, emiOfferFor } from '../../../../packages/plugin-emi/src/offer-for'
import DiscountCodeField from '../../../storefront/src/components/cart/discount-code-field'
import type { PlainEmi } from '../../../storefront/src/lib/plain-html/main-product/emi'

const [out, template] = process.argv.slice(2)
if (!out || !template) throw new Error('usage: gen-blocks-cart.tsx <cases.json> <cart..json>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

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

type RsDiscount = {
  label: string
  code: string | null
  amountPaise: number
  freeShipping: boolean
  codeRejected: string | null
  breaks?: Record<string, { items: number; percent: number | null; savedPaise: number; groupSavedPaise: number }>
  nudge?: { needed: number; product: string | null; percent: number | null; amountPaise: number; giftNeeded?: number | null } | null
}

/** `own::cart::CartPage`. */
type RsCart = {
  lines: RsLine[]
  subtotalPaise: number
  collections: string
  skipped: { titles: string[]; more: number } | null
  discount: RsDiscount | null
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

/** `lineThumb`: the WebP copy at least 360 wide (the widest when none is), else the picture. */
function thumb(l: RsLine): string | null {
  if (!l.imageUrl) return null
  const widths = Object.keys(l.imageVariants ?? {})
    .map(Number)
    .filter((w) => Number.isFinite(w))
    .sort((a, b) => a - b)
  const w = widths.find((x) => x >= 360) ?? widths.at(-1)
  return (w && l.imageVariants?.[String(w)]?.webp) || l.imageUrl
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

/** `blocksCartView`'s view of a cart with lines. */
function toView(c: RsCart, emi: PlainEmi | null) {
  const d = c.discount
  return {
    shopHref: c.collections,
    taxNote: c.abroad ? 'Shipping calculated at checkout.' : 'Taxes included. Shipping calculated at checkout.',
    priceChangedNote: c.priceNote,
    lines: c.lines.map((l) => ({
      id: l.id,
      variantId: l.variant,
      productHandle: l.handle,
      productTitle: l.title,
      variantTitle: l.variantTitle === 'Default' ? '' : l.variantTitle,
      imageUrl: thumb(l),
      quantity: l.quantity,
      unitPricePaise: l.unitPaise,
      linePaise: l.quantity * l.unitPaise,
      available: l.extra ? l.quantity : l.available,
      dealExtra: l.extra ? { kind: l.extra, dealId: 'd' } : null,
      listPricePaise: l.listPaise,
      preorder: l.preorder
        ? { badge: l.preorder.badge ?? 'Pre-order', note: l.preorder.note ?? null }
        : null,
      priceChanged: l.saleEnded,
      tier: d?.breaks?.[l.id] ?? null,
    })),
    itemCount: c.lines.reduce((n, l) => n + l.quantity, 0),
    subtotalPaise: c.subtotalPaise,
    discount: d?.label && d.amountPaise > 0 ? { label: d.label, paise: d.amountPaise } : null,
    nudge: d?.nudge ?? null,
    totalPaise: c.totalPaise,
    shippingLabel: c.shippingLabel,
    freeShippingPaise: c.freeShippingPaise,
    paymentLabels: c.paymentLabels,
    upi: c.upi,
    emi: emi ? emiOfferFor(configOf(emi), c.totalPaise) : null,
    skipped: c.skipped ?? undefined,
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

const CARTS: RsCart[] = [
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
    skipped: { titles: ['Only one'], more: 1 },
    discount: { label: 'FREESHIP', code: 'FREESHIP', amountPaise: 0, freeShipping: true, codeRejected: null },
    lines: [line(1, { quantity: 2, available: 1 }), line(2, { quantity: 1, available: 0 })],
    moneyFormat: '₹{{amount_no_decimals}}',
    shippingLabel: 'Free',
    paymentLabels: [],
  }),
  base({
    discount: { label: 'Glide 12.5', code: 'HALF', amountPaise: 43737, freeShipping: false, codeRejected: null, breaks: { '0190a1b2-0000-7000-8000-000000000001': { items: 4, percent: 12.5, savedPaise: 43737, groupSavedPaise: 87475 } }, nudge: { needed: 2, product: 'Glasspad 1', percent: 12.5, amountPaise: 87475 } },
    totalPaise: 306163,
    upi: { totalPaise: 300000, savePaise: 6163 },
    freeShippingPaise: 0,
    paymentLabels: ['UPI', 'Cards', 'Cash on delivery', 'EMI'],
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

let n = 0
const one = (type: string, props: Record<string, unknown> = {}) => ({ type, props: { id: `${type}-${n++}`, ...props } })

type Case = { name: string; item: Record<string, unknown>; cart: RsCart; emi?: PlainEmi }
const cases: Case[] = []
const tpl = (JSON.parse(readFileSync(template, 'utf8')) as { content: Record<string, unknown>[] }).content
CARTS.forEach((cart, i) => tpl.forEach((s, j) => cases.push({ name: `template-${i}-${j}`, item: s, cart })))

const blocks: [string, Record<string, unknown>][] = [
  ['title-plain', one('BlocksCartTitle')],
  ['title-plain-back-no-count', one('BlocksCartTitle', { heading: 'Bag & co', showCount: false, showBack: true })],
  ['title-tight', one('BlocksCartTitle', { look: 'tight', showBack: true })],
  ['lines-plain', one('BlocksCartLines')],
  ['lines-small', one('BlocksCartLines', { imageSize: 'small' })],
  ['lines-large', one('BlocksCartLines', { imageSize: 'large', padding: { top: 8, bottom: 0, left: 0, right: 0 } })],
  ['lines-odd-size', one('BlocksCartLines', { imageSize: 'huge' })],
  ['lines-soft', one('BlocksCartLines', { look: 'soft' })],
  ['note', one('BlocksCartNote')],
  ['note-words', one('BlocksCartNote', { label: 'Gift <note>', placeholder: 'Say "hi"' })],
  ['free', one('BlocksFreeShipping')],
  ['summary-plain', one('BlocksCartSummary')],
  ['summary-plain-free', one('BlocksCartSummary', { showFree: true })],
  ['summary-plain-code', one('BlocksCartSummary', { showCode: true })],
  ['summary-plain-upi', one('BlocksCartSummary', { showUpi: true, showEmi: true })],
  ['summary-large-all', one('BlocksCartSummary', { look: 'large', showCode: true, showFree: true, showUpi: true, showEmi: true })],
  ['checkout-plain', one('BlocksCheckoutButton')],
  ['checkout-plain-no-methods', one('BlocksCheckoutButton', { showMethods: false, label: 'Pay & go' })],
  ['checkout-plain-bar', one('BlocksCheckoutButton', { phoneBar: true })],
  ['checkout-raised', one('BlocksCheckoutButton', { look: 'raised' })],
  ['checkout-raised-bar', one('BlocksCheckoutButton', { look: 'raised', phoneBar: true })],
  ['contents', one('BlocksCartContents', { content: [one('BlocksCartLines'), one('BlocksCartNote')] })],
  ['empty-state', one('BlocksEmptyState', { content: [one('BlocksText', { body: '<p>x</p>' })] })],
]
for (const [name, item] of blocks) CARTS.forEach((cart, i) => cases.push({ name: `${name}-${i}`, item, cart }))

// The EMI line under the total: each provider mix at totals around the app's and the providers'
// minimums and Snapmint's plan ranges, in the store's template and in single summaries.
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
const TOTALS = [99900, 100000, 149999, 150000, 199900, 300000, 349900, 649900, 4999999, 25000000]
const emiItems: [string, Record<string, unknown>][] = [
  ['summary', one('BlocksCartSummary', { showEmi: true })],
  [
    'summary-large-upi',
    one('BlocksCartSummary', { look: 'large', showUpi: true, showEmi: true, showCode: true }),
  ],
  ['summary-off', one('BlocksCartSummary', { showUpi: true })],
]
for (const [en, emi] of EMIS) {
  for (const total of TOTALS) {
    const cart = base({
      lines: [line(1, { unitPaise: total, listPaise: total })],
      upi: { totalPaise: total - 5000, savePaise: 5000 },
    })
    for (const [name, item] of emiItems) {
      cases.push({ name: `emi-${en}-${total}-${name}`, item, cart, emi })
    }
    tpl.forEach((s, j) => {
      cases.push({ name: `emi-${en}-${total}-template-${j}`, item: s, cart, emi })
    })
  }
}
// A discount lowers the total the line is worked out on.
cases.push({
  name: 'emi-snapmint-discounted-summary',
  item: one('BlocksCartSummary', { showEmi: true }),
  cart: base({
    lines: [line(1, { unitPaise: 160000, listPaise: 160000 })],
    discount: {
      label: 'TEN',
      code: 'TEN',
      amountPaise: 16000,
      freeShipping: false,
      codeRejected: null,
    },
    totalPaise: 144000,
  }),
  emi: emiOf([SNAP]),
})

// Markets with their own pricing (the same as `gen_cart_page.tsx`'s).
const v = (k: number) => `0190a1b2-1111-7000-8000-00000000000${k}`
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
const marketItems: [string, Record<string, unknown>][] = [
  ['summary-large-all', one('BlocksCartSummary', { look: 'large', showCode: true, showFree: true, showUpi: true, showEmi: true })],
  ['checkout-plain-bar', one('BlocksCheckoutButton', { phoneBar: true })],
]
PRICINGS.forEach((pricing, pi) => {
  CARTS.forEach((c, i) => {
    const cart = { ...c, pricing }
    // The store's template for the carts with every kind of amount (free shipping and UPI,
    // breaks and a nudge, gifts and add-ons, a percent break, pre-orders with a break).
    if ([1, 2, 3, 7, 9].includes(i)) {
      tpl.forEach((s, j) => cases.push({ name: `market-${pi}-template-${i}-${j}`, item: s, cart }))
    }
    if (pi === 1 || pi === 4 || pi === 9 || pi === 10) {
      for (const [name, item] of marketItems) cases.push({ name: `market-${pi}-${name}-${i}`, item, cart })
    }
  })
})
// A catalog's fixed prices pulling the total's shift below zero.
cases.push({
  name: 'market-shift-below-zero-template',
  item: tpl[0] as Record<string, unknown>,
  cart: base({
    lines: [line(1, { quantity: 2 }), line(2)],
    discount: { label: 'BIG', code: 'BIG', amountPaise: 900000, freeShipping: false, codeRejected: null },
    totalPaise: 149700,
    freeShippingPaise: 499900,
    upi: { totalPaise: 146700, savePaise: 3000 },
    pricing: { currency: 'GBP', rate: 0.00945, adjustmentBp: 0, rounding: 'none', fixedMinor: { [v(1)]: 100 } },
  }),
})
// The EMI line stays in rupees in a market.
for (const total of [199900, 649900]) {
  for (const pricing of [PRICINGS[0], PRICINGS[2], PRICINGS[9]]) {
    const cart = base({ lines: [line(1, { unitPaise: total, listPaise: total })], upi: { totalPaise: total - 5000, savePaise: 5000 }, pricing })
    cases.push({ name: `market-emi-${pricing?.currency}-${total}-summary`, item: marketItems[0]?.[1] as Record<string, unknown>, cart, emi: emiOf([RZP, SNAP, VEL, CF]) })
  }
}

async function draw(
  item: Record<string, unknown>,
  cart: RsCart,
  emi: PlainEmi | null,
): Promise<string> {
  const metadata = {
    cartView: toView(cart, emi),
    cartActions: {
      setQuantity: async () => {},
      discountField: createElement(DiscountCodeField, { discount: cart.discount as never }),
    },
  }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  const data = await resolveAllData({ root: { props: {} }, content: [item] } as never, config as never, metadata)
  const resolved = (data as { content: Record<string, unknown>[] }).content[0] as never
  const provider = { format: cart.moneyFormat, pricing: cart.pricing ?? null }
  return renderToString(createElement(MoneyFormatProvider, provider, renderBlock(resolved, components, puck) as never))
}

const results = []
for (const c of cases) {
  const meta = c.emi ? { cart: c.cart, emi: c.emi } : { cart: c.cart }
  const html = await draw(c.item, c.cart, c.emi ?? null)
  results.push({ name: c.name, item: c.item, meta, html })
}
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
