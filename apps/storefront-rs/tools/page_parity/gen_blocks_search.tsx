/**
 * Exact-HTML cases for the Blocks theme's search page once words are searched (Rust
 * `blocks/search.rs` + the listing blocks in `blocks/browse.rs`, `layout.rs`, `card.rs`): the
 * "Waimers native v2" search template (the `search-0` case of `content_kit_cases.json`) drawn by
 * React's `renderToString` of `renderBlock` over `browseView`s shaped as `blocksBrowseView` builds
 * them for `kind: 'search'` (results, a second page with a sort and a correction, nothing found,
 * filters that leave nothing).
 *
 * Bun finds React from the importing file's folder, so run a copy that sits in packages/blocks
 * (imports pointed at `./src/`), with that package's node_modules installed:
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-search.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-search.tsx <out.json> <content_kit_cases.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolveAllData } from '@puckeditor/core'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out, kit] = process.argv.slice(2)
if (!out || !kit)
  throw new Error('usage: gen_blocks_search.tsx <out.json> <content_kit_cases.json>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

async function draw(
  item: Record<string, unknown>,
  metadata: Record<string, unknown>,
): Promise<string> {
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  const data = await resolveAllData(
    { root: { props: {} }, content: [item] } as never,
    config as never,
    metadata,
  )
  const resolved = (data as { content: Record<string, unknown>[] }).content[0] as never
  return renderToString(renderBlock(resolved, components, puck) as never)
}

const template = (
  JSON.parse(readFileSync(kit, 'utf8')) as { name: string; item: Record<string, unknown> }[]
).find((c) => c.name === 'search-0')?.item
if (!template) throw new Error('no search-0 case')

const SORTS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'best-selling', label: 'Best selling' },
  { value: 'price-ascending', label: 'Price, low to high' },
  { value: 'price-descending', label: 'Price, high to low' },
  { value: 'created-descending', label: 'Date, new to old' },
]
const product = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `prod-${n}`,
  handle: `glass-pad-${n}`,
  title: `Glass pad ${n} & "co"`,
  vendor: n % 2 ? 'Hachiware' : null,
  productType: null,
  pricePaise: 349900 + n * 10000,
  mrpPaise: n === 1 ? 499900 : null,
  available: n === 3 ? 0 : 4,
  images:
    n === 2
      ? []
      : [
          { url: `/m/pad-${n}.jpg`, alt: n === 1 ? 'Pad one' : null },
          { url: `/m/pad-${n}b.jpg`, alt: null },
        ],
  quickAddVariantId: n === 1 ? `var-${n}` : null,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...extra,
})
const groups = [
  {
    id: 'availability',
    title: 'Availability',
    param: 'filter.v.availability',
    type: 'list',
    values: [
      { value: '1', label: 'In stock', count: 2, checked: false },
      { value: '0', label: 'Out of stock', count: 1, checked: false },
    ],
    open: true,
  },
  {
    id: 'vendor',
    title: 'Brand',
    param: 'filter.p.vendor',
    type: 'list',
    values: [{ value: 'Hachiware', label: 'Hachiware', count: 2, checked: false }],
    open: false,
  },
]
const view = (extra: Record<string, unknown>) => ({
  kind: 'search',
  path: '/search',
  q: 'glass pad',
  title: 'Search: glass pad',
  description: null,
  imageUrl: null,
  imageVariants: null,
  corrected: null,
  products: [product(1), product(2), product(3)],
  total: 3,
  page: 1,
  pages: 1,
  sort: 'relevance',
  sortParam: null,
  sorts: SORTS,
  groups,
  active: [],
  clearHref: '/search?q=glass+pad',
  pageHref: '/search?q=glass+pad&page={page}',
  ...extra,
})

const cases: { name: string; view: Record<string, unknown> }[] = [
  { name: 'results', view: view({}) },
  {
    name: 'page-two-sorted-corrected',
    view: view({
      q: 'glas pad',
      title: 'Search: glas pad',
      corrected: 'glass pad',
      products: [product(4), product(5)],
      total: 50,
      page: 2,
      pages: 3,
      sort: 'price-ascending',
      sortParam: 'price-ascending',
      clearHref: '/search?q=glas+pad&sort_by=price-ascending',
      pageHref: '/search?q=glas+pad&sort_by=price-ascending&page={page}',
    }),
  },
  {
    name: 'nothing-found',
    view: view({
      q: 'zzz <b>',
      title: 'Search: zzz <b>',
      products: [],
      total: 0,
      groups: [],
      clearHref: '/search?q=zzz+%3Cb%3E',
      pageHref: '/search?q=zzz+%3Cb%3E&page={page}',
    }),
  },
  {
    name: 'filters-leave-nothing',
    view: view({
      products: [],
      total: 0,
      groups: [
        {
          ...groups[1],
          values: [{ value: 'Hachiware', label: 'Hachiware', count: 0, checked: true }],
          open: true,
        },
      ],
      active: [{ label: 'Hachiware', href: '/search?q=glass+pad' }],
      pageHref: '/search?q=glass+pad&filter.p.vendor=Hachiware&page={page}',
    }),
  },
]

const results: {
  name: string
  item: Record<string, unknown>
  view: Record<string, unknown>
  html: string
}[] = []
for (const c of cases)
  results.push({
    name: c.name,
    item: template,
    view: c.view,
    html: await draw(template, { browseView: c.view }),
  })
writeFileSync(out, JSON.stringify(results, null, 1))
console.log(`${results.length} cases`)
