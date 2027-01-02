/**
 * Exact-HTML cases for the product write-up block (Rust `blocks/product_below_parts.rs`,
 * `product_write_up`) over descriptions with text runs that meet: React's `renderToString` puts
 * `<!-- -->` between two bare text runs, which Rust's rich text writer (`own/richtext.rs`,
 * `nodes_ssr`) now copies. Each case is a description (a Lexical document or plain text) and a
 * "package contents" field, drawn as `KitProductWriteUp` through `renderBlock` over the real
 * `createBlocksConfig` components on the `product_below_tabs_addons.html` fixture's product.
 * The output is `testdata/product_write_up_cases.json`.
 *
 * Run a copy that sits in packages/blocks (imports pointed at `./src/`):
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-write-up.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-write-up.tsx <testdata dir> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) throw new Error('usage: gen-blocks-write-up.tsx <testdata dir> <out.json>')

type Json = Record<string, any>

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

const text = readFileSync(`${dir}/product_below_tabs_addons.html`, 'utf8')
const base = JSON.parse(text.slice('<!--CASE '.length, text.indexOf('-->\n'))).product as Json

// Lexical node helpers.
const t = (text: string, format = 0) => ({ type: 'text', text, format, detail: 0, mode: 'normal', style: '', version: 1 })
const p = (...children: Json[]) => ({ type: 'paragraph', children, version: 1 })
const h = (tag: string, ...children: Json[]) => ({ type: 'heading', tag, children, version: 1 })
const br = { type: 'linebreak', version: 1 }
const doc = (...children: Json[]) => ({ root: { type: 'root', children, version: 1 } })
const li = (...children: Json[]) => ({ type: 'listitem', children, version: 1 })
const list = (listType: string, ...children: Json[]) => ({ type: 'list', listType, children, version: 1 })
const link = (url: string, ...children: Json[]) => ({ type: 'link', url, children, version: 1 })

/** (name, description, package contents). */
const CASES: [string, unknown, string][] = [
  ['two-runs', doc(p(t('A light mouse '), t('for fast games.'))), ''],
  ['three-runs-and-bold', doc(p(t('One '), t('two '), t('bold', 1), t(' three'), t(' four'))), ''],
  ['every-format-between', doc(p(t('a'), t('b', 2), t('c'), t('d', 8), t('e'), t('f', 4), t('g'), t('h', 16), t('i', 32), t('j', 64), t('k'), t('l', 3), t('m'), t('n'))), ''],
  ['highlight-is-bare', doc(p(t('Plain '), t('marked', 128), t(' again'), t('!', 129), t('end'))), ''],
  ['empty-run-between', doc(p(t('Left'), t(''), t('Right'), t('', 1), t('After'))), ''],
  ['escaping', doc(p(t('5 < 6 & "quotes" '), t("it's <b>bold</b>"), t(' & more'))), ''],
  ['link-runs', doc(p(t('See '), link('https://example.com/a?b=1&c=2', t('our '), t('guide')), t(' and '), t('more'), link('/x', t('here')))), ''],
  ['linebreak-and-tab', doc(p(t('Before'), br, t('after'), t(' joined'), { type: 'tab', version: 1 }, t('tabbed'), t(' too'))), ''],
  ['lost-nodes-between', doc(p(t('Left'), { type: 'mystery', text: 'x' }, t('Right'), { type: 'image', src: 'javascript:x' }, t('End'))), ''],
  ['list-runs', doc(list('bullet', li(t('One '), t('item')), li(t('Two'), t(' bits'), t(' here')))), ''],
  ['checklist-runs', doc(list('check', { ...li(t('Done '), t('thing')), checked: true }, { ...li(t('Open'), t(' thing')), checked: false })), ''],
  ['nested-list-runs', doc(list('number', { type: 'listitem', children: [t('Outer '), t('item'), list('bullet', li(t('In'), t('ner')))] })), ''],
  ['quote-runs', doc({ type: 'quote', children: [t('Said '), t('so'), t('.', 1)] }), ''],
  ['code-block-runs', doc({ type: 'code', language: 'js', children: [{ type: 'code-highlight', text: 'let' , highlightType: 'keyword'}, { type: 'code-highlight', text: ' x' }, { type: 'code-highlight', text: ' = 1' }, br, t('tail'), t(' end')] }), ''],
  ['table-runs', doc({ type: 'table', children: [{ type: 'tablerow', children: [{ type: 'tablecell', headerState: 1, children: [p(t('Head'), t('er'))] }, { type: 'tablecell', children: [p(t('Ce'), t('ll'))] }] }] }), ''],
  ['collapsible-runs', doc({ type: 'collapsible-container', open: true, children: [{ type: 'collapsible-title', children: [t('Ti'), t('tle')] }, { type: 'collapsible-content', children: [p(t('Body '), t('text'))] }] }), ''],
  ['heading-parts-with-runs', doc(p(t('Intro '), t('line')), h('h2', t('Shape '), t('& feel')), p(t('Small '), t('and flat.')), h('h3', t('Specs')), p(t('Weight'), t(': 60 g'))), ''],
  ['bold-title-part', doc(p(t('Opening '), t('words')), p(t('Specs', 1), br, t('Weight: '), t('60 g'), br, t('- Colour: '), t('Black')), p(t('After '), t('rows'))), 'Mouse\nCable: 1.8 m'],
  ['said-in-the-box', doc(h('h2', t('In the box')), p(t('Pad '), t('x1'))), 'Pad'],
  ['contents-only', doc(p(t(''))), 'Pad: 1\n- Sleeve'],
  ['plain-text-description', 'First line\nSecond & <line>\n\nThird', 'Box: 1'],
  ['aligned-runs', doc({ ...p(t('Centre '), t('text')), format: 'center', indent: 1 }), ''],
  ['runs-in-formatted-nesting', doc(p(link('/a', t('x', 1), t('y'), t('z')), t('w'))), ''],
]

const results = CASES.map(([name, description, contents]) => {
  const product = { ...base, description }
  const fields = { package_contents: { text: contents, html: '' } }
  const metadata = { product: { ...product, fields }, productPage: { fields } }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  const item = { type: 'KitProductWriteUp', props: { id: 'KitProductWriteUp-t', contents: true } }
  const html = renderToString(renderBlock(item as never, components, puck) as never)
  return { name, description, contents, html }
})
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
