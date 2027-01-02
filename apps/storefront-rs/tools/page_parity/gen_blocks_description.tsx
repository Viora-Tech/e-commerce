/**
 * Exact-HTML cases for the Blocks product Description block (Rust `blocks/more.rs`,
 * `description`) over descriptions with text runs that meet: React's `renderToString` puts
 * `<!-- -->` between two bare text runs, which Rust's rich text writer (`own/richtext.rs`,
 * `nodes_ssr`) copies. The Description reads the product from the section's scope, so each case
 * is a Main product section (`BlocksMainProduct`, its content only the Description) on a product
 * page (`metadata.product`), drawn through `renderBlock` over the real `createBlocksConfig`
 * components, in the same case shape as `gen_blocks_sections.tsx`. The output is
 * `testdata/description_cases.json`.
 *
 * Run a copy that sits in packages/blocks (imports pointed at `./src/`):
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-description.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-description.tsx <out.json>
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen-blocks-description.tsx <out.json>')

type Json = Record<string, any>
type Item = { type: string; props: Record<string, unknown> }

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as unknown as Record<string, { defaultProps?: Record<string, unknown> }>
const defaults = (type: string) => structuredClone(components[type]?.defaultProps ?? {}) as Record<string, unknown>

// Lexical node helpers.
const t = (text: string, format = 0) => ({ type: 'text', text, format, detail: 0, mode: 'normal', style: '', version: 1 })
const p = (...children: Json[]) => ({ type: 'paragraph', children, version: 1 })
const h = (tag: string, ...children: Json[]) => ({ type: 'heading', tag, children, version: 1 })
const br = { type: 'linebreak', version: 1 }
const doc = (...children: Json[]) => ({ root: { type: 'root', children, version: 1 } })
const li = (...children: Json[]) => ({ type: 'listitem', children, version: 1 })
const list = (listType: string, ...children: Json[]) => ({ type: 'list', listType, children, version: 1 })
const link = (url: string, ...children: Json[]) => ({ type: 'link', url, children, version: 1 })
const long = 'A long line about the pad & its "cloth" <surface>, which goes on past the cut. '

function detailWith(description: unknown) {
  const variant = { id: 'v-one', title: 'Default', sku: null, barcode: null, pricePaise: 499900, mrpPaise: null, available: 3, purchasable: true, optionValueIds: [], imageUrl: null, imageUrls: [], preorder: false, preorderRoom: null }
  return { id: 'p-d', handle: 'desc', title: 'Desc', description, vendor: 'Brand', productType: 'Pad', launchAt: null, preorder: null, fields: {}, images: [], options: [], variants: [variant] }
}

/** (name, description, Description props). */
const CASES: [string, unknown, Record<string, unknown>][] = [
  ['two-runs', doc(p(t('A light mouse '), t('for fast games.'))), {}],
  ['three-runs-and-bold', doc(p(t('One '), t('two '), t('bold', 1), t(' three'), t(' four'))), {}],
  ['every-format-between', doc(p(t('a'), t('b', 2), t('c'), t('d', 8), t('e'), t('f', 4), t('g'), t('h', 16), t('i', 32), t('j', 64), t('k'), t('l', 3), t('m'), t('n'))), {}],
  ['highlight-is-bare', doc(p(t('Plain '), t('marked', 128), t(' again'), t('!', 129), t('end'))), {}],
  ['empty-run-between', doc(p(t('Left'), t(''), t('Right'), t('', 1), t('After'))), {}],
  ['escaping', doc(p(t('5 < 6 & "quotes" '), t("it's <b>bold</b>"), t(' & more'))), {}],
  ['link-runs', doc(p(t('See '), link('https://example.com/a?b=1&c=2', t('our '), t('guide')), t(' and '), t('more'), link('/x', t('here')))), {}],
  ['linebreak-and-tab', doc(p(t('Before'), br, t('after'), t(' joined'), { type: 'tab', version: 1 }, t('tabbed'), t(' too'))), {}],
  ['lost-nodes-between', doc(p(t('Left'), { type: 'mystery', text: 'x' }, t('Right'), { type: 'image', src: 'javascript:x' }, t('End'))), {}],
  ['list-runs', doc(list('bullet', li(t('One '), t('item')), li(t('Two'), t(' bits'), t(' here')))), {}],
  ['numbered-list-runs', doc(list('number', li(t('First'), t(' step')), li(t('Second')))), {}],
  ['checklist-runs', doc(list('check', { ...li(t('Done '), t('thing')), checked: true }, { ...li(t('Open'), t(' thing')), checked: false })), {}],
  ['nested-list-runs', doc(list('number', { type: 'listitem', children: [t('Outer '), t('item'), list('bullet', li(t('In'), t('ner')))] })), {}],
  ['quote-runs', doc({ type: 'quote', children: [t('Said '), t('so'), t('.', 1)] }), {}],
  ['code-block-runs', doc({ type: 'code', language: 'js', children: [{ type: 'code-highlight', text: 'let', highlightType: 'keyword' }, { type: 'code-highlight', text: ' x' }, { type: 'code-highlight', text: ' = 1' }, br, t('tail'), t(' end')] }), {}],
  ['table-runs', doc({ type: 'table', children: [{ type: 'tablerow', children: [{ type: 'tablecell', headerState: 1, children: [p(t('Head'), t('er'))] }, { type: 'tablecell', children: [p(t('Ce'), t('ll'))] }] }] }), {}],
  ['collapsible-runs', doc({ type: 'collapsible-container', open: true, children: [{ type: 'collapsible-title', children: [t('Ti'), t('tle')] }, { type: 'collapsible-content', children: [p(t('Body '), t('text'))] }] }), {}],
  ['headings-with-runs', doc(p(t('Intro '), t('line')), h('h2', t('Shape '), t('& feel')), p(t('Small '), t('and flat.')), h('h3', t('Specs')), p(t('Weight'), t(': 60 g'))), {}],
  ['aligned-runs', doc({ ...p(t('Centre '), t('text')), format: 'center', indent: 1 }), {}],
  ['runs-in-formatted-nesting', doc(p(link('/a', t('x', 1), t('y'), t('z')), t('w'))), {}],
  ['runs-short-clamp', doc(p(t('Short '), t('& sweet.'))), { clamp: true }],
  ['runs-long-clamp', doc(p(t(long), t(long), t(long)), p(t(long), t(long)), p(t('Tail'), t('.'))), { clamp: true }],
  ['runs-long-no-clamp', doc(p(t(long), t(long), t(long), t(long))), { clamp: false }],
  ['empty-paragraph-runs', doc(p(t(''), t('')), p(t('Only'), t(' this'))), {}],
  ['plain-text-description', 'First line\nSecond & <line>\n\nThird', {}],
  ['plain-text-long-clamp', `${long}${long}${long}${long}`, { clamp: true }],
]

const results = CASES.map(([name, description, props]) => {
  const leaf: Item = { type: 'BlocksProductDescription', props: { ...defaults('BlocksProductDescription'), ...props, id: `${name}-1` } }
  const item: Item = { type: 'BlocksMainProduct', props: { ...defaults('BlocksMainProduct'), id: `${name}-0`, content: [leaf] } }
  const meta = { grids: {}, inject: {}, pageProduct: detailWith(description) }
  const metadata = { product: meta.pageProduct, appBlockContext: { deliveryChecker: { estimate: async () => ({ ok: false, error: '' }) } } }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  const html = renderToString(renderBlock(item as never, components as never, puck) as never)
  return { name, item, meta, html }
})
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
