/**
 * Exact-HTML cases for Back in stock's sign-up in the Blocks product page's full buy buttons
 * (Rust `main_product/notify.rs`, drawn by `blocks/product_parts.rs`): fixtures of
 * `testdata/product_buy_<base>.html` drawn as `gen_blocks_product.tsx` draws them, with the
 * product route's `productPage.notify` (`backInStockContext` installed: the storefront's real
 * `NotifyMeForm`, the WhatsApp field off, a campaign widget as `notifyWidgetOf` gives it). Each
 * case names its widget; the output is `testdata/product_notify_cases.json`.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to copies of
 * packages/blocks/src (`./src/`) and apps/storefront/src/components/product/notify-me-*.tsx +
 * apps/storefront/src/data/back-in-stock.ts (`./sf/`), with a tsconfig whose `paths` name
 * React, Puck and the workspace packages (an installed checkout's node_modules), `@/*` → `./sf/*`,
 * `@commerce/blocks` → `./src/index.ts`, and stubs for `@/lib/back-in-stock-actions` (the server
 * action; never called while rendering) and `@commerce/blocks/phone-input-lazy` (unused with the
 * WhatsApp field off):
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' -e 's#../../../storefront/src/#./sf/#' \
 *     <this file> > <dir>/gen-blocks-notify.tsx
 *   cd <dir> && bun --no-env-file gen-blocks-notify.tsx <testdata dir> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'
import NotifyMeForm from '../../../storefront/src/components/product/notify-me-form'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) throw new Error('usage: gen-blocks-notify.tsx <testdata dir> <out.json>')

type Json = Record<string, any>
type Item = { type: string; props: Json }

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

const fixture = (name: string): Json => {
  const text = readFileSync(`${dir}/product_buy_${name}.html`, 'utf8')
  return JSON.parse(text.slice('<!--CASE '.length, text.indexOf('-->\n')))
}

const preorderOf = (p: Json | null) =>
  p && {
    enabled: true,
    buttonLabel: p.buttonLabel,
    shipDate: p.shipDate,
    note: p.note,
    depositPreview: p.deposit,
    nonRefundableDepositDays: p.nonRefundableDays,
    badgeText: p.badgeText,
    preorderPricePaise: p.pricePaise,
    colours: p.colours,
  }

/** `notifyWidgetOf(defaults)`, the campaign a store gets before it changes anything. */
const DEFAULT_WIDGET = {
  buttonText: 'Notify me when available',
  buttonStyle: 'theme',
  buttonBackground: '#008060',
  buttonTextColor: '#ffffff',
  buttonRadius: 'medium',
  display: 'popup',
  popupHeading: 'Notify me',
  popupDescription: 'Would you like us to let you know when {product} becomes available?',
  emailPlaceholder: 'Email',
  emailError: 'Enter a valid email address',
  submitText: 'Notify me',
  disclaimer: "We'll only email you when the product becomes available.",
  successHeading: 'Thank you!',
  successMessage: "We'll let you know as soon as it's back.",
  newsletter: false,
  newsletterText: 'Also send me news and offers',
  newsletterPrechecked: false,
}

/** (name, fixture, widget changes). */
const CASES: [string, string, Json][] = [
  ['soldout-popup', 'page_soldout', {}],
  [
    'soldout-popup-custom',
    'page_soldout',
    {
      buttonStyle: 'custom',
      buttonBackground: '#1a2b3c',
      buttonTextColor: '#fafafa',
      buttonRadius: 'full',
      buttonText: "Tell me when it's back",
      popupHeading: 'Get an alert <now>',
      popupDescription: '{product} & friends',
    },
  ],
  ['soldout-inline', 'page_soldout', { display: 'inline', submitText: 'Alert me', disclaimer: '' }],
  ['soldout-inline-note', 'page_soldout', { display: 'inline', emailPlaceholder: 'you@shop.in' }],
  ['multi-popup', 'page_multi', {}],
  ['multi-inline', 'page_multi', { display: 'inline' }],
]

const metadataOf = (c: Json, widget: Json) => ({
  product: { ...c.product, preorder: preorderOf(c.preorder), notSoldHere: c.notSoldHere === true },
  productActions: { addToCart: async () => null, buyNow: async () => ({ href: '/checkout' }) },
  productPage: {
    fields: c.product.fields,
    collection: c.product.collection,
    policyPanels: c.panels,
    upiDiscount: c.upi,
    notify: { Form: NotifyMeForm, whatsappEnabled: false, buttonText: null, widget },
  },
  appBlockContext: { rating: c.rating ? { rating: c.rating[0], count: c.rating[1] } : null },
})

const results = CASES.map(([name, base, change]) => {
  const c = fixture(base)
  const widget = { ...DEFAULT_WIDGET, ...change }
  const puck = { metadata: metadataOf(c, widget), isEditing: false, renderDropZone: () => null, dragRef: null }
  const html = renderToString(renderBlock(c.item as never, components, puck) as never)
  return { name, base, widget, html }
})
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
