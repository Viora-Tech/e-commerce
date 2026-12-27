/**
 * Parity corpus for the structural theme pieces, rendered by the REAL TypeScript section path
 * (`renderLiquidSection`, `renderLiquidLayout`, `liquidPlacement`, `shopifySectionId` from
 * packages/core): `form` (types, hidden inputs, return_to, posted/error, Forms app off),
 * `paginate`, `section` (static sections with their wrapper), `sections` (group markers and the
 * layout split), `content_for` (theme blocks, nested blocks, static blocks, `closest`), app
 * blocks (`render block` on `@app`, slots, editor placeholder).
 *
 *   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/structural.ts <out-dir>
 *
 * Writes `<out>/structural.theme.json` ({ files, settings, globals, cases: [{ id, kind, input,
 * runtime, expected }] }); the Rust side is `liquid::theme::parity_structural`
 * (LIQUID_PARITY_DIR=<out> cargo test --release structural -- --nocapture).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildThemeBundle, engineFor } from '../../../../packages/core/src/theme-import/bundle'
import { newRenderBudget } from '../../../../packages/core/src/theme-import/engine'
import { liquidPlacement, shopifySectionId } from '../../../../packages/core/src/theme-import/fields'
import { renderLiquidLayout, renderLiquidSection } from '../../../../packages/core/src/theme-import/render'

process.env.TZ = 'UTC'

const files: Record<string, string> = {
  'sections/forms.liquid': `{%- form 'product', product, id: 'pf', class: 'f "x"', novalidate: true, data-off: false, return_to: '/cart' -%}
[{{ form.id }}|{{ form.posted_successfully? }}|{{ form.errors | json }}|{{ form.email }}]
{%- endform -%}
{%- form 'contact' -%}C{{ form.id }}{%- endform -%}
{%- form 'customer', class: 'news' -%}N{{ form.posted_successfully }}{{ form.errors | json }}{%- endform -%}
{%- form 'customer_login' -%}L{%- endform -%}
{%- form 'localization', id: nil -%}{{ form.id }}{%- endform -%}
{%- form 'mystery', return_to: 5 -%}M{%- endform -%}
{%- form section.settings.kind -%}K{%- endform -%}
{%- form 'product' -%}no object{%- endform -%}
{% schema %}{"settings":[{"id":"kind","type":"text","default":"cart"}]}{% endschema %}`,
  'sections/pages.liquid': `{%- paginate collection.products by 1 -%}{{ paginate | json }}{%- endpaginate -%}
{%- paginate items by 12 -%}{{ paginate.pages }}/{{ paginate.items }}/{{ paginate.next.url }}{%- endpaginate -%}
{%- paginate items by 5 -%}|{{ paginate.pages }}/{{ paginate.next | json }}/{{ paginate.previous | json }}/{{ paginate.parts.size }}{%- endpaginate -%}
{%- paginate items by section.settings.per_page -%}|{{ paginate.page_size }}{%- endpaginate -%}
{%- paginate nothing by 3 -%}|{{ paginate.pages }}{{ paginate.items }}{%- endpaginate -%}
{%- paginate items | slice: 0, 2 by 1 -%}|{{ paginate.items }}{%- endpaginate -%}
{% schema %}{"settings":[{"id":"per_page","type":"range","default":4}]}{% endschema %}`,
  'sections/cart-drawer.liquid': `<drawer data-note="{{ section.settings.note }}" data-id="{{ section.id }}">{{ section.index }}/{{ section.blocks.size }}{% section 'missing-one' %}</drawer>
{% schema %}{"tag":"aside","class":"drawer-wrap","settings":[{"id":"note","type":"text","default":"default note"},{"id":"link","type":"url","default":"shopify://collections/mice"}]}{% endschema %}`,
  'sections/host.liquid': `<host>{% section 'cart-drawer' %}{% sections 'header-group' %}</host>{{ section.settings.link }}`,
  'sections/main.liquid': `<main-s id="{{ section.id }}" data-loc="{{ section.location }}" data-i="{{ section.index0 }}">
{%- for block in section.blocks -%}
{%- case block.type -%}
{%- when '@app' -%}<app>{% render block %}</app>
{%- when 'text' -%}<t {{ block.shopify_attributes }}>{{ block.settings.body }}|{{ block.settings.size }}</t>
{%- else -%}<o>{{ block.type }}:{{ block.static }}:{{ block.disabled }}:{{ block.blocks.size }}</o>
{%- endcase -%}
{%- endfor -%}
<cf>{% content_for 'blocks', variant: 'wide', closest.product: section.settings.pick %}</cf>
<one>{% content_for 'block', type: 'badge', id: 'static-badge' %}</one>
<two>{% content_for 'block', type: 'badge', id: 'never-saved', variant: 'x' %}</two>
<off>{% content_for 'block', type: 'badge', id: 'off-badge' %}</off>
</main-s>
{% schema %}{"settings":[{"id":"title","type":"text","default":"Hello"},{"id":"pick","type":"text","default":"picked"},{"id":"link","type":"url"}],"blocks":[{"type":"text","settings":[{"id":"body","type":"text","default":"Body"},{"id":"size","type":"select","default":"m"}]},{"type":"@app"},{"type":"@theme"}]}{% endschema %}`,
  'blocks/group.liquid': `<g d="{{ commerce_block_depth }}" v="{{ variant }}" c="{{ closest.product }}" s="{{ section.id }}" {{ block.shopify_attributes }}>{{ block.settings.label }}{% content_for 'blocks' %}{% render 'block-snippet' %}</g>
{% schema %}{"settings":[{"id":"label","type":"text","default":"Group"}]}{% endschema %}`,
  'blocks/text.liquid': `<bt d="{{ commerce_block_depth }}" v="{{ variant }}" c="{{ closest.product }}">{{ block.settings.body }}</bt>
{% schema %}{"settings":[{"id":"body","type":"text","default":"T"}]}{% endschema %}`,
  'blocks/badge.liquid': `<badge id="{{ block.id }}" u="{{ block.unplaced }}" v="{{ variant }}">{{ block.settings.label }}</badge>
{% schema %}{"settings":[{"id":"label","type":"text","default":"Badge default"}]}{% endschema %}`,
  'blocks/dynamic.liquid': `<dyn>{{ block.settings.title }}|{{ block.settings.whole.title }}</dyn>
{% schema %}{"settings":[{"id":"title","type":"text"},{"id":"whole","type":"text"}]}{% endschema %}`,
  'snippets/block-snippet.liquid': `<bs>{{ block.id }}/{{ section.id }}/{{ closest.product }}/{{ variant }}</bs>`,
  'layout/theme.liquid': `<!doctype html>
<html lang="en" class="no-js" data-x='1'>
<head>
<title>Shop</title>
<meta name="viewport" content="width=device-width">
<link rel="canonical" href="https://x.test/">
<link rel="shortcut icon" href="/favicon.png?v=1&amp;b=2">
<style>body{}</style>
<script src="/a.js"></script>
</head>
<body class="t" id=body-id>
<svg hidden>sprite</svg>
<div id="header-group" class="hg">{% sections 'header-group' %}</div>
<main id="MainContent" role="main">{{ content_for_layout }}</main>
{% sections 'footer-group' %}{% sections 'other' %}
{% section 'cart-drawer' %}
</body>
</html>`,
  'config/settings_data.json': '{}',
}

const settings = {
  sections: { 'cart-drawer': { settings: { note: 'saved note' } } },
}

const fakeProduct = { id: 77, title: 'Mouse', handle: 'mouse' }
const globals = {
  product: fakeProduct,
  collection: { title: 'All', products: [fakeProduct, fakeProduct, fakeProduct] },
  items: Array.from({ length: 30 }, (_, i) => i),
  shop: { name: 'Test' },
  settings: {},
}

type Runtime = { postedForm?: string | null; formsAvailable?: boolean; designMode?: boolean; reviews?: boolean }

const judgeme = 'shopify://apps/judge-me-reviews/blocks/review_widget/abc'
const klaviyo = 'shopify://apps/klaviyo-email/blocks/back_in_stock/xyz'

const mainBlocks = [
  { id: 'b1', type: 'text', settings: { body: 'First' } },
  { id: 'b2', type: judgeme, settings: {} },
  { id: 'b3', type: 'group', settings: { label: 'G' }, blocks: [
    { id: 'c1', type: 'text', settings: { body: 'Child' } },
    { id: 'c2', type: 'group', settings: {}, blocks: [{ id: 'd1', type: 'text', settings: {} }] },
    { id: 'c3', type: 'text', settings: {}, disabled: true },
  ] },
  { id: 'b4', type: 'text', settings: { body: 'Hidden' }, disabled: true },
  { id: 'static-badge', type: 'badge', settings: { label: 'Placed' }, static: true },
  { id: 'off-badge', type: 'badge', settings: {}, static: true, disabled: true },
  { id: 'b5', type: klaviyo, settings: {} },
  { id: 'b6', type: '@app/legacy', settings: {} },
  { id: 'b7', type: 'dynamic', settings: { title: 'Now {{ closest.product.title }}!', whole: '{{ closest.product }}' } },
]

type Case = {
  id: string
  kind: 'section' | 'layout' | 'placement' | 'section_id'
  input: Record<string, unknown>
  runtime: Runtime
}

const cases: Case[] = [
  { id: 'forms', kind: 'section', input: { id: 'template--1__forms', type: 'forms', settings: {}, blocks: [], location: 'template', index: 0 }, runtime: {} },
  { id: 'forms-posted', kind: 'section', input: { id: 's', type: 'forms', settings: { kind: 'customer' }, blocks: [], location: 'template', index: 2 }, runtime: { postedForm: 'product' } },
  { id: 'forms-error', kind: 'section', input: { id: 's', type: 'forms', settings: {}, blocks: [], location: 'template', index: 0 }, runtime: { postedForm: 'customer_error', formsAvailable: false } },
  { id: 'pages', kind: 'section', input: { id: 'p', type: 'pages', settings: {}, blocks: [], location: 'template', index: 0 }, runtime: {} },
  { id: 'pages-setting', kind: 'section', input: { id: 'p', type: 'pages', settings: { per_page: 7 }, blocks: [], location: 'template', index: 0 }, runtime: {} },
  { id: 'static-section', kind: 'section', input: { id: 'h', type: 'host', settings: {}, blocks: [], location: 'template', index: 0 }, runtime: {} },
  { id: 'missing-section', kind: 'section', input: { id: 'h', type: 'nope', settings: {}, blocks: [], location: 'template', index: 0 }, runtime: {} },
  { id: 'blocks', kind: 'section', input: { id: 'template--9__main', type: 'main', settings: {}, blocks: mainBlocks, location: 'template', index: 3 }, runtime: {} },
  { id: 'blocks-reviews', kind: 'section', input: { id: 'm', type: 'main', settings: { pick: 'chosen' }, blocks: mainBlocks, location: 'template', index: 0 }, runtime: { reviews: true } },
  { id: 'blocks-editor', kind: 'section', input: { id: 'm', type: 'main', settings: {}, blocks: mainBlocks, location: 'footer-group', index: 1 }, runtime: { designMode: true } },
  { id: 'layout', kind: 'layout', input: {}, runtime: {} },
  {
    id: 'placement',
    kind: 'placement',
    input: { props: { id: 'LiquidSection-hero', sectionType: 'main', sectionKey: 'hero', title: 'From props', pick: 'p2', link: 'shopify://products/mouse', other: 'x', blocks: [{ type: 'text', settings: { body: 'P' } }, { id: 'g', type: 'group', static: true, settings: {} }, 'junk'] }, location: 'header-group', index: 4 },
    runtime: {},
  },
  { id: 'section-ids', kind: 'section_id', input: { keys: ['hero', 'main', 'featured_xYz'], locations: ['template', 'header-group', 'footer-group', 'product.alt'] }, runtime: {} },
]

const bundle = buildThemeBundle({
  themeId: 'structural-test',
  version: '1',
  textFiles: new Map(Object.entries(files)),
  assetChecksums: new Map(),
  settings,
})

function pageContext(rt: Runtime) {
  const runtime = {
    assetUrl: (f: string) => `/assets/${f}`,
    assetText: () => null,
    locale: {},
    currency: 'INR',
    moneyFormat: '₹{{amount}}',
    fonts: new Map(),
    nonce: '',
    shopifyHost: null,
    ...(rt.postedForm !== undefined ? { postedForm: rt.postedForm } : {}),
    ...(rt.formsAvailable !== undefined ? { formsAvailable: rt.formsAvailable } : {}),
  }
  const cache = {
    missing: false,
    fill: async () => {},
    judgeme: () => (rt.reviews ? {} : null),
  }
  return {
    bundle,
    entry: engineFor(bundle),
    globals: structuredClone(globals),
    runtime,
    options: { request: { designMode: rt.designMode === true } },
    cache,
    budget: newRenderBudget(),
  } as never
}

const out = process.argv[2] ?? '.'
const results = []
for (const c of cases) {
  let expected: unknown
  const errors: string[] = []
  const onError = (e: unknown) => errors.push(String((e as Error)?.message ?? e))
  if (c.kind === 'section') expected = await renderLiquidSection(pageContext(c.runtime), c.input as never, onError)
  else if (c.kind === 'layout') {
    const parts = await renderLiquidLayout(pageContext(c.runtime), onError)
    expected = { ...parts, fonts: [] }
  } else if (c.kind === 'placement') {
    const i = c.input as { props: Record<string, unknown>; location: string; index: number }
    const schema = bundle.sections.get(i.props.sectionType as string)?.schema
    const placed = liquidPlacement(i.props, schema, i.location, i.index)
    expected = { placed, html: await renderLiquidSection(pageContext(c.runtime), placed as never, onError) }
  } else {
    const i = c.input as { keys: string[]; locations: string[] }
    expected = i.locations.flatMap((l) => i.keys.map((k) => shopifySectionId(k, l)))
  }
  results.push({ ...c, expected, errors })
}
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'structural.theme.json'), JSON.stringify({ files, settings, globals, cases: results }))
console.log(`structural: ${results.length} cases rendered by TS -> ${out}`)
