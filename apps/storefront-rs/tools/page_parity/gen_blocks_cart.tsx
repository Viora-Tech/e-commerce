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
 *     <this file> > <dir>/gen-blocks-cart.tsx
 *   cd <dir> && bun --no-env-file gen-blocks-cart.tsx <blocks_cart_cases.json> <cart..json>
 *
 * `<cart..json>` is the Blocks theme's cart template (`theme_template.sections`, read-only).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolveAllData } from '@puckeditor/core'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import MoneyFormatProvider from '../../../../packages/blocks/src/components/money-format-provider'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'
import DiscountCodeField from '../../../storefront/src/components/cart/discount-code-field'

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

/** `blocksCartView`'s view of a cart with lines. */
function toView(c: RsCart) {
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
      preorder: null,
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
    emi: null,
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
]

let n = 0
const one = (type: string, props: Record<string, unknown> = {}) => ({ type, props: { id: `${type}-${n++}`, ...props } })

type Case = { name: string; item: Record<string, unknown>; cart: RsCart }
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

async function draw(item: Record<string, unknown>, cart: RsCart): Promise<string> {
  const metadata = {
    cartView: toView(cart),
    cartActions: {
      setQuantity: async () => {},
      discountField: createElement(DiscountCodeField, { discount: cart.discount as never }),
    },
  }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  const data = await resolveAllData({ root: { props: {} }, content: [item] } as never, config as never, metadata)
  const resolved = (data as { content: Record<string, unknown>[] }).content[0] as never
  return renderToString(createElement(MoneyFormatProvider, { format: cart.moneyFormat }, renderBlock(resolved, components, puck) as never))
}

const results = []
for (const c of cases) results.push({ name: c.name, item: c.item, meta: { cart: c.cart }, html: await draw(c.item, c.cart) })
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
