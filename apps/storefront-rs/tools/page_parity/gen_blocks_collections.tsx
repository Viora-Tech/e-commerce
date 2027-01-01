/**
 * Exact-HTML cases for the collections list `/collections` on a Blocks theme (Rust
 * `own::pages::blocks_collections_index_html`): React's `renderToString` of the real page
 * component (apps/storefront/src/app/-s/[storeId]/collections/page.tsx) with Next's real
 * `next/image` and `next/link` and the Blocks `Icon`, over the tiles `listCollections` gives.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to copies of
 * the page (`./sf/app/collections-page.tsx`), `@/data/collections` (`./sf/data/collections.ts`)
 * and `packages/blocks/src/components/icon.tsx` (`./icon.tsx`), with a tsconfig whose `paths`
 * name React, React DOM and Next, `@commerce/blocks` → a file re-exporting `./icon`, `@/*` →
 * `./sf/*`, and stubs for the page's server modules:
 *
 * - `@/lib/store-context`: `inStore(_, fn) => fn(null)`; `@/lib/collections`: `listCollections`
 *   gives `globalThis.__tiles` (the case's tiles, in `listCollections`' shape);
 * - `@/components/theme/page-styles`: draws nothing. Its `<link precedence>` is hoisted into the
 *   head by React, so the section holds nothing of it (live page, 31 Dec 2026), and the Blocks
 *   page's head links the whole stylesheet instead (`blocks::stylesheets`);
 * - `@/lib/loyalty-view`, `@/lib/page-share`, `@/lib/seo`: only `generateMetadata` reads them.
 *
 *   sed 's#../../../storefront/src/app/-s/\[storeId\]/collections/page#./sf/app/collections-page#' \
 *     <this file> > <dir>/gen-blocks-collections.tsx
 *   cd <dir> && NODE_ENV=production bun --no-env-file gen-blocks-collections.tsx <out.json>
 *
 * `NODE_ENV=production`: as the live server; in development `next/image` refuses hosts that
 * are not in the (absent) `next.config` remote patterns.
 *
 * `next/image` runs on Next's default image config (deviceSizes 640..3840, quality 75, no SVG),
 * which is what the storefront's `next.config.ts` leaves in place: a 480 wide tile gets the 640
 * and 1080 copies, as the live page shows.
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import CollectionsIndex from '../../../storefront/src/app/-s/[storeId]/collections/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen-blocks-collections.tsx <out.json>')

type Tile = { handle: string; title: string; imageUrl: string | null; productCount: number }

const cdn = 'https://cdn.koomerce.app/stores/259813c5-2ef9-0198-7fd0-e760f4273725/media'
const cases: { name: string; tiles: Tile[] }[] = [
  { name: 'empty', tiles: [] },
  {
    name: 'waimers-like',
    tiles: [
      { handle: 'atk', title: 'ATK', imageUrl: `${cdn}/01a12b59-6a86-77ad-816c-275d672c20c7-4b2ece56.jpg`, productCount: 40 },
      { handle: 'abyssgaming', title: 'AbyssGaming', imageUrl: `${cdn}/01a12b5a-untitled-design-10.png`, productCount: 1 },
      { handle: 'accessories', title: 'Accessories', imageUrl: null, productCount: 0 },
    ],
  },
  {
    name: 'odd-urls',
    tiles: [
      { handle: 'a', title: 'Spaces', imageUrl: 'https://cdn.shopify.com/s/files/1/x/my photo (1).jpg?v=12&w=3', productCount: 2 },
      { handle: 'b', title: "Quote's", imageUrl: "https://cdn.koomerce.app/it's ~ok!*.webp", productCount: 3 },
      { handle: 'c', title: 'Unicode', imageUrl: 'https://cdn.koomerce.app/कीबोर्ड-ü.png', productCount: 4 },
      { handle: 'd', title: 'Relative', imageUrl: '/uploads/stores/s/media/m.png', productCount: 5 },
      { handle: 'e', title: 'Svg', imageUrl: 'https://cdn.koomerce.app/logo.svg', productCount: 6 },
      { handle: 'f', title: 'Svg with query', imageUrl: 'https://cdn.koomerce.app/logo.SVG?x=1', productCount: 7 },
      { handle: 'g', title: 'Svg query only', imageUrl: 'https://cdn.koomerce.app/logo.png?f=.svg', productCount: 8 },
      { handle: 'h', title: 'Empty', imageUrl: '', productCount: 9 },
      { handle: 'i', title: 'Data', imageUrl: 'data:image/png;base64,iVBORw0KGgo=', productCount: 10 },
      { handle: 'j', title: 'Blob', imageUrl: 'blob:https://x/1', productCount: 11 },
    ],
  },
  {
    name: 'odd-text',
    tiles: [
      { handle: 'tom-&-jerry', title: 'Tom & Jerry <"best"> \'s', imageUrl: null, productCount: 1 },
      { handle: 'ünï code', title: 'कीबोर्ड', imageUrl: null, productCount: 1000 },
    ],
  },
]

const results: { name: string; tiles: Tile[]; html: string }[] = []
for (const c of cases) {
  ;(globalThis as { __tiles?: Tile[] }).__tiles = c.tiles
  const el = await CollectionsIndex({ params: Promise.resolve({ storeId: 's' }) })
  results.push({ name: c.name, tiles: c.tiles, html: renderToString(el) })
}
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases → ${out}`)
