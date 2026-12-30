/**
 * Exact-HTML cases for BlocksProductGrid's grid settings the Results grid never sets (Rust
 * `blocks/card.rs` `product_grid_with`): `numbered`, `rowGap`, `evenRows`, `wideColumns`, and the
 * "Waimers native v2" Hall of fame page's sections. Same case shape as `gen_blocks_home.tsx`
 * (`grids` = the collection's card products by block id); the Rust test is `grid_tests.rs`.
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-grid.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-grid.tsx <out.json> <templates dir>
 *
 * `<templates dir>` holds `page.hall-of-fame.json` (`theme_template.sections`, read-only from
 * the local database).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out, dir] = process.argv.slice(2)
if (!out || !dir) throw new Error('usage: gen_blocks_grid.tsx <out.json> <templates dir>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

type Item = Record<string, unknown> & { type: string; props: Record<string, unknown> }
type Meta = { grids?: Record<string, unknown[]> }

/** Puts each grid's products in place, as `resolveAllData` does. */
function withResolved(item: Item, meta: Meta): Item {
  const props = { ...item.props }
  const grid = meta.grids?.[String(props.id ?? '')]
  if (item.type === 'BlocksProductGrid' && grid)
    Object.assign(props, { resolved: grid, hasCard: Array.isArray(props.content) && props.content.length > 0 })
  for (const [k, v] of Object.entries(props))
    if (Array.isArray(v) && v.every((c) => c && typeof c === 'object' && 'type' in c && 'props' in c))
      props[k] = v.map((c) => withResolved(c as Item, meta))
  return { ...item, props }
}

function draw(item: Item, meta: Meta): string {
  const puck = { metadata: {}, isEditing: false, renderDropZone: () => null, dragRef: null }
  return renderToString(renderBlock(withResolved(item, meta) as never, components, puck) as never)
}

/** Every block of a tree, depth first. */
function blocksOf(value: unknown, found: Item[] = []): Item[] {
  if (Array.isArray(value)) for (const v of value) blocksOf(v, found)
  else if (value && typeof value === 'object') {
    const o = value as Item
    if (typeof o.type === 'string' && o.props && typeof o.props === 'object') found.push(o)
    for (const v of Object.values(o)) blocksOf(v, found)
  }
  return found
}

/** Card products as `listCardProducts` gives them. */
function cardProducts(k: number, from = 0) {
  return Array.from({ length: k }, (_, j) => {
    const i = j + from
    return {
      id: `p${i}`,
      handle: `prod-${i}`,
      title: `Product ${i} & "co"`,
      vendor: 'Brand',
      productType: 'Mouse',
      pricePaise: 499900 + i * 100,
      mrpPaise: i % 2 ? 599900 : null,
      available: i % 4 === 3 ? 0 : 5,
      images: i % 5 === 4 ? [] : [{ url: `/m/p${i}.jpg`, alt: i % 2 ? `Alt ${i}` : null }, { url: `/m/p${i}b.jpg`, alt: null }],
      quickAddVariantId: `v${i}`,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
  })
}

const one = (type: string, props: Record<string, unknown>, content?: Item[]): Item => ({
  type,
  props: { id: `${type}-t`, ...props, ...(content ? { content } : {}) },
})

const cases: { name: string; item: Item; meta: Meta }[] = []
const add = (name: string, item: Item, meta: Meta = {}) => cases.push({ name, item, meta })

// ---- The Hall of fame page ----
const hall = (JSON.parse(readFileSync(join(dir, 'page.hall-of-fame.json'), 'utf8')) as { content: Item[] }).content
const hallGrids: Record<string, unknown[]> = {}
let n = 0
for (const b of blocksOf(hall))
  if (b.type === 'BlocksProductGrid') {
    n += 1
    hallGrids[String(b.props.id)] = cardProducts(n === 1 ? 11 : 3, n)
  }
hall.forEach((s, i) => add(`hall-${i}`, s, { grids: hallGrids }))

// ---- Grid settings ----
const gridCard = one('BlocksProductCard', { id: 'gc', gap: 0, even: true, boxed: true, ratio: 'square', layout: 'below', radius: 'theme', productHandle: '' }, [
  one('BlocksCardImage', { id: 'gci' }),
  one('BlocksCardTitle', { id: 'gct' }),
  one('BlocksCardPrice', { id: 'gcp' }),
])
const grid = (name: string, props: Record<string, unknown>, k = 4) =>
  add(`grid-${name}`, one('BlocksProductGrid', { id: `g-${name}`, source: 'collection', collectionHandle: 'mice', layout: 'grid', ...props }, [gridCard]), { grids: { [`g-${name}`]: cardProducts(k) } })
grid('numbered', { numbered: true })
grid('numbered-many', { numbered: true, columns: 3, rowGap: 40, phoneGap: 16 }, 12)
grid('numbered-false', { numbered: false, evenRows: false })
grid('row-gap', { rowGap: 40 })
grid('row-gap-zero', { rowGap: 0, gap: 8 })
grid('row-gap-big', { rowGap: 200, gap: 300 })
grid('row-gap-neg', { rowGap: -8 })
grid('row-gap-frac', { rowGap: 13.5 })
grid('even', { evenRows: true, columns: 5, phoneColumns: '1' })
grid('even-numbered', { evenRows: true, numbered: true, phoneColumns: 'carousel', phoneGap: 4 }, 5)
for (const wide of [4, 5, 6, 7]) grid(`wide-${wide}`, { wideColumns: wide, columns: 3 })
grid('all', { columns: 6, phoneColumns: '2', gap: 24, rowGap: 40, phoneGap: 16, wideColumns: 6, evenRows: true, numbered: true }, 7)

writeFileSync(out, JSON.stringify(cases.map((c) => ({ ...c, html: draw(c.item, c.meta) })), null, 1))
console.log(`${cases.length} cases`)
