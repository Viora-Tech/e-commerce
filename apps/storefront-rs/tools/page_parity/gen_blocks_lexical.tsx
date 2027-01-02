/**
 * Exact-HTML cases for the product page blocks that draw stored body copy (Rust
 * `blocks/product_parts.rs`: `KitProductFolds` rows and the `KitProductUpi` sheet) over copy
 * saved by the retired Lexical field, as a JSON string or as an object: `richtextNode` turns it
 * into HTML with `lexicalToHtml` (ported in `main_product/lexical.rs`) and the allow-list. Each
 * case is a Main product section holding the block, drawn through `renderBlock` over the real
 * `createBlocksConfig` components with the metadata the product route hands the template, on the
 * `product_buy_looks.html` fixture's product (it has a UPI discount), in the same case shape as
 * `gen_blocks_product.tsx`. The output is `testdata/product_lexical_cases.json`.
 *
 * Run a copy that sits in packages/blocks (imports pointed at `./src/`):
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-lexical.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-lexical.tsx <testdata dir> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) throw new Error('usage: gen-blocks-lexical.tsx <testdata dir> <out.json>')

type Json = Record<string, any>
type Item = { type: string; props: Json }

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

const BASE = 'looks'
const text = readFileSync(`${dir}/product_buy_${BASE}.html`, 'utf8')
const c = JSON.parse(text.slice('<!--CASE '.length, text.indexOf('-->\n'))) as Json

/** What the product route hands the template (as `gen_blocks_product.tsx`). */
const metadata = {
  product: { ...c.product, preorder: null, notSoldHere: c.notSoldHere === true },
  productActions: { addToCart: async () => null, buyNow: async () => ({ href: '/checkout' }) },
  productPage: { fields: c.product.fields, collection: c.product.collection, policyPanels: c.panels, upiDiscount: c.upi },
  appBlockContext: { rating: c.rating ? { rating: c.rating[0], count: c.rating[1] } : null },
}
if (c.preorder) throw new Error('the base fixture has a pre-order; pick another')

// Lexical node helpers.
const t = (text: string, format = 0) => ({ type: 'text', text, format, detail: 0, mode: 'normal', style: '', version: 1 })
const p = (...children: unknown[]) => ({ type: 'paragraph', children, version: 1 })
const h = (tag: string, ...children: unknown[]) => ({ type: 'heading', tag, children, version: 1 })
const br = { type: 'linebreak', version: 1 }
const doc = (...children: unknown[]) => ({ root: { type: 'root', children, version: 1 } })
const li = (...children: unknown[]) => ({ type: 'listitem', children, version: 1 })
const list = (listType: string, ...children: unknown[]) => ({ type: 'list', listType, children, version: 1 })
const link = (url: string, ...children: unknown[]) => ({ type: 'link', url, children, version: 1 })

/** Lexical bodies, each used as a JSON string and as an object. */
const BODIES: [string, Json][] = [
  ['paragraphs', doc(p(t('Wipe with a '), t('dry', 1), t(' cloth.')), p(t('No soap & no "water".')))],
  ['empty-root', doc()],
  ['empty-paragraph', doc(p())],
  ['formats', doc(p(t('b', 1), t('i', 2), t('s', 4), t('u', 8), t('all', 15), t('code', 16), t('hl', 128)))],
  ['heading-and-list', doc(h('h2', t('Care')), list('bullet', li(t('Dry cloth')), li(t('No soap'))), h('h5', t('Small')), list('number', li(t('One'))))],
  ['links', doc(p(t('Steps at '), link('https://example.com/upi?a=1&b=2', t('our guide')), t(', '), { ...link('/pages/upi', t('here')), target: '_blank' }, t(', '), link('javascript:alert(1)', t('not this')), t(', '), link('mailto:help@example.com', t('mail'))))],
  ['linebreaks-quote-rule', doc(p(t('Line'), br, t('next')), { type: 'quote', children: [t('Quoted')] }, { type: 'horizontalrule' }, p(t('after')))],
  ['image-and-youtube', doc(p({ type: 'image', src: '/media/upi.png', altText: 'UPI "app"', width: 320.5, height: 0 }), { type: 'youtube', videoID: 'dQw4w9WgXcQ' }, { type: 'image', src: 'data:x', altText: 'gone' })],
  ['table-code-collapsible', doc({ type: 'table', children: [{ type: 'tablerow', children: [{ type: 'tablecell', children: [p(t('Pay'))] }, { type: 'tablecell', children: [p(t('₹1 < ₹2'))] }] }] }, { type: 'code', children: [{ type: 'code-highlight', text: 'upi://pay' }] }, { type: 'collapsible-container', children: [{ type: 'collapsible-title', children: [t('More')] }, { type: 'collapsible-content', children: [p(t('Body'))] }] })],
  ['unicode', doc(p(t('UPI से भुगतान करें 😀 — ₹2 off')))],
]

const section = (id: string, leaf: Item): Item => ({ type: 'BlocksMainProduct', props: { id: `${id}-s`, content: [leaf] } })
const folds = (id: string, text: unknown): Item =>
  section(id, { type: 'KitProductFolds', props: { id, rows: [{ title: 'Care', field: '', text }, { title: 'Returns', field: '', text: 'Ask us.' }] } })
const upi = (id: string, body: unknown): Item =>
  section(id, { type: 'KitProductUpi', props: { id, note: 'Save with UPI', heading: 'How to pay', body, helpLabel: 'Help', helpLink: 'https://wa.me/1' } })

const CASES: [string, Item][] = []
for (const [name, body] of BODIES) {
  CASES.push([`folds-${name}-string`, folds(`f-${name}`, JSON.stringify(body))])
  CASES.push([`folds-${name}-object`, folds(`fo-${name}`, body)])
  CASES.push([`upi-${name}-string`, upi(`u-${name}`, JSON.stringify(body))])
  CASES.push([`upi-${name}-object`, upi(`uo-${name}`, body)])
}
CASES.push(['folds-pretty-string', folds('f-pretty', `  ${JSON.stringify(BODIES[0]![1], null, 2)}`)])
CASES.push(['upi-no-help-link', section('u-nohelp', { type: 'KitProductUpi', props: { id: 'u-nohelp', note: 'Save', heading: '', body: JSON.stringify(BODIES[0]![1]), helpLabel: '', helpLink: '' } })])
CASES.push(['folds-two-lexical-rows', section('f-two', { type: 'KitProductFolds', props: { id: 'f-two', rows: [{ title: 'Care', field: '', text: JSON.stringify(BODIES[0]![1]) }, { title: 'Box', field: '', text: BODIES[4]![1] }] } })])

const draw = (item: Item) => {
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  return renderToString(renderBlock(item as never, components, puck) as never)
}

const results = CASES.map(([name, item]) => ({ name, base: BASE, item, html: draw(item) }))
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
