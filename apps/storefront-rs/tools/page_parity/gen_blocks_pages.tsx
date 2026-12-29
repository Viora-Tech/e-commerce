/**
 * Exact-HTML cases for the Blocks kit's page blocks (Rust `blocks/content_kit.rs`): Accordion,
 * Timeline, Form and Stat, as the "Waimers native v2" FAQ, Roadmap, Contact and Find your match
 * pages save them plus single blocks, each run through Puck's `resolveAllData` (the accordion's
 * "Open the first item") and React's `renderToString` of `renderBlock`.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits in packages/blocks
 * (imports pointed at `./src/`), with that package's node_modules installed:
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-pages.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-pages.tsx <out.json> <templates dir>
 *
 * `<templates dir>` holds `page.faq.json`, `page.roadmap.json`, `page.contact.json` and
 * `page.find-your-match.json`, `collection..json`, `cart..json` and `search..json` (the theme's `theme_template.sections`, read-only).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAllData } from '@puckeditor/core'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out, dir] = process.argv.slice(2)
if (!out || !dir) throw new Error('usage: gen_blocks_pages.tsx <out.json> <templates dir>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

async function draw(item: Record<string, unknown>, metadata: Record<string, unknown>): Promise<string> {
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  const data = await resolveAllData({ root: { props: {} }, content: [item] } as never, config as never, metadata)
  const resolved = (data as { content: Record<string, unknown>[] }).content[0] as never
  return renderToString(renderBlock(resolved, components, puck) as never)
}

const tpl = (name: string) =>
  (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { content: Record<string, unknown>[] }).content

let n = 0
const one = (type: string, props: Record<string, unknown>) => ({ type, props: { id: `${type}-${n++}`, ...props } })
const text = (body: string) => one('BlocksText', { body })
const row = (title: string, open: boolean, body = 'Answer') => one('KitAccordionItem', { title, open, content: [text(`<p>${body}</p>`)] })

type Meta = { cart?: boolean; search?: boolean }
const cases: { name: string; item: Record<string, unknown>; meta: Meta }[] = []
const add = (name: string, item: Record<string, unknown>, meta: Meta = {}) => cases.push({ name, item, meta })
/** An empty cart's `cartView`, as `blocksCartView` builds it. */
const emptyCart = {
  shopHref: '/collections',
  taxNote: 'Taxes included.',
  priceChangedNote: 'Price changed',
  lines: [],
  itemCount: 0,
  subtotalPaise: 0,
  discount: null,
  totalPaise: 0,
  shippingLabel: 'Shipping at checkout',
  freeShippingPaise: null,
  paymentLabels: [],
}

for (const page of ['faq', 'roadmap', 'contact', 'find-your-match'])
  tpl(`page.${page}.json`).forEach((s, i) => add(`${page}-${i}`, s))

add('accordion-default', one('KitAccordion', {}))
add('accordion-chevron-single', one('KitAccordion', { icon: 'chevron', multiOpen: false, content: [row('One & two', false), row('Three', true)] }))
add('accordion-first-off', one('KitAccordion', { openFirst: false, content: [row('Open', true), row('Shut', false)] }))
add('accordion-first-on', one('KitAccordion', { openFirst: true, look: 'numbered', content: [row('Shut', false), row('B', false)] }))
add('accordion-unsaved', one('KitAccordion', { content: [row('Open', true), row('Shut', true)] }))
add('accordion-item-hidden-child', one('KitAccordionItem', { title: '<b>', open: false, content: [{ type: 'BlocksText', props: { body: 'x', _hidden: true } }] }))

const entries = [
  { when: 'Q1 2026', title: 'Glass pads', text: '<p>Shipped <a href="/x">here</a>.</p><p>Two</p>', status: 'done', link: '/collections/glass', linkLabel: 'Shop' },
  { when: 'Q1 2026', title: '', text: '', status: 'now', picture: { url: '/m/t.jpg', alt: 'A pad', variants: { '320': { avif: '/m/t-320.avif', webp: '/m/t-320.webp' } } } },
  { when: '', title: 'Later "soon"', text: 'Plain words\nline two', status: 'odd', link: 'javascript:alert(1)', linkLabel: 'Bad' },
  { when: '2027', title: 'Blank text', text: '   ', status: 'planned', picture: { url: '/m/u.jpg' } },
]
add('timeline-line', one('KitTimeline', { entries, note: 'Plans & dates change.' }))
add('timeline-cards', one('KitTimeline', { entries, layout: 'cards' }))
add('timeline-default', one('KitTimeline', {}))
add('timeline-empty', one('KitTimeline', { entries: [] }))

const field = (props: Record<string, unknown>) => one('KitFormField', { input: 'text', options: '', placeholder: '', required: false, ...props })
add('form-default', one('KitForm', {}))
add('form-plain', one('KitForm', {
  button: '',
  content: [
    field({ kind: 'name', label: 'Name', required: true, placeholder: 'You' }),
    field({ kind: 'other', label: 'Size [pick]', input: 'select', options: 'S\nM\n\nL ', help: 'Pick one' }),
    field({ kind: 'other', label: 'Colour', input: 'select', options: 'Red\nBlue', firstChosen: true, placeholder: 'Choose' }),
    field({ kind: 'other', label: '[]', input: 'textarea' }),
    field({ kind: 'other', label: 'Source', input: 'fixed', options: 'site\nother' }),
    field({ kind: 'other', label: 'Order number', savedAs: ' order ', input: 'text' }),
    field({ kind: 'message', label: 'Message', required: true, half: true }),
    text('<p>Between fields</p>'),
  ],
}))
add('field-no-id', { type: 'KitFormField', props: { label: 'Mail', kind: 'email', required: true } })

// The collection template's "You might also like": four cards with no collection chosen.
for (const s of tpl('collection..json')) {
  const json = JSON.stringify(s)
  if (json.includes('BlocksCollectionCard')) add('collection-cards', s)
}
add('collection-card-plain', one('BlocksCollectionCard', {}))
add('collection-card-padded', one('BlocksCollectionCard', { padding: { top: 8, bottom: 0, left: 0, right: 0 } }))

// The cart template over an empty cart, and its blocks with no cart at all.
tpl('cart..json').forEach((s, i) => add(`cart-${i}`, s, { cart: true }))
add('cart-title-tight', one('BlocksCartTitle', { heading: 'Bag & co', look: 'tight', showBack: true }), { cart: true })
add('cart-title-plain', one('BlocksCartTitle', {}), { cart: true })
add('cart-empty-state-when', one('BlocksEmptyState', { when: 'nothing', content: [text('<p>x</p>')] }), { cart: true })
add('cart-no-view', tpl('cart..json')[0] as never)

// The search template before any words are searched, and its blocks.
const searchStart = {
  kind: 'search', path: '/search', q: '', title: 'Search', description: null, imageUrl: null,
  products: [], total: 0, page: 1, pages: 1, sort: 'relevance', sorts: [], groups: [], active: [],
  clearHref: '/search', pageHref: '/search',
}
tpl('search..json').forEach((s, i) => add(`search-${i}`, s, { search: true }))
add('search-box-plain', one('BlocksSearchBox', { placeholder: '', button: '' }), { search: true })
add('search-box-field', one('BlocksSearchBox', { look: 'field', placeholder: 'Find "it"' }), { search: true })
add('search-no-view', tpl('search..json')[0] as never)

add('stat-default', one('KitStat', {}))
add('stat-figure', one('KitStat', { value: '4.9', label: 'Rating', size: 'figure', alignment: 'left', before: '~', after: 'stars' }))
add('stat-figure-word', one('KitStat', { value: '12k', label: '', size: 'figure', after: '+' }))
add('stat-medium', one('KitStat', { value: '48', label: 'Hours', size: 'medium', before: '24-', after: 'hrs' }))

const results: { name: string; item: Record<string, unknown>; html: string }[] = []
for (const c of cases) results.push({ ...c, html: await draw(c.item, c.meta.cart ? { cartView: emptyCart } : c.meta.search ? { browseView: searchStart } : {}) })
writeFileSync(out, JSON.stringify(results, null, 1))
console.log(`${results.length} cases`)
