/**
 * Exact-HTML cases for the Blocks product page blocks (Rust `blocks/product*.rs`): each case is a
 * block tree drawn on a product page (`BlocksMainProduct`, a `KitProduct`, or a block outside
 * the section) over the product data of one `testdata/product_buy_<base>.html` fixture, and
 * React's `renderToString` of `renderBlock` over the real `createBlocksConfig` components with
 * the metadata the product route hands the template (`product`, `productPage`,
 * `appBlockContext.rating`); a `KitProduct` in a tree sells the same product. The first cases
 * re-draw the fixtures themselves (Rust's test checks they still equal the fixture files), so a
 * change in how this tool builds the metadata shows up. The trees live in
 * `testdata/product_extra_trees.json`; the output is `testdata/product_page_cases.json`.
 *
 * Run a copy that sits in packages/blocks (imports pointed at `./src/`):
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-product.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-product.tsx <testdata dir> <out.json>
 *
 * React resolves from packages/blocks/node_modules; a copy elsewhere needs a tsconfig whose `paths`
 * name React, Puck and the workspace packages (as for `gen_blocks_cart.tsx`).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) throw new Error('usage: gen-blocks-product.tsx <testdata dir> <out.json>')

type Json = Record<string, any>
type Item = { type: string; props: Json }

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

/** A fixture's case head (`<!--CASE {...}-->`). */
const fixture = (name: string): Json => {
  const text = readFileSync(`${dir}/product_buy_${name}.html`, 'utf8')
  return JSON.parse(text.slice('<!--CASE '.length, text.indexOf('-->\n')))
}

/** The fixture's pre-order (Rust `PlainPreorder` names) as `ProductDetail.preorder`. */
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

/** What the product route hands the template for this case. */
const metadataOf = (c: Json, onPage: boolean) => ({
  product: {
    ...c.product,
    preorder: preorderOf(c.preorder),
    notSoldHere: c.notSoldHere === true,
  },
  productActions: { addToCart: async () => null, buyNow: async () => ({ href: '/checkout' }) },
  productPage: onPage
    ? {
        fields: c.product.fields,
        collection: c.product.collection,
        policyPanels: c.panels,
        upiDiscount: c.upi,
      }
    : undefined,
  appBlockContext: { rating: c.rating ? { rating: c.rating[0], count: c.rating[1] } : null },
})

/** A `KitProduct` in the tree sells the fixture's product too (`resolved`, as `resolveData` adds). */
const withChosen = (item: Item, c: Json): Item => {
  const props = { ...item.props }
  if (item.type === 'KitProduct' && !props.resolved)
    props.resolved = { product: metadataOf(c, false).product }
  for (const [k, v] of Object.entries(props))
    if (Array.isArray(v) && v.every((x) => x && typeof x === 'object' && 'type' in x && 'props' in x))
      props[k] = v.map((x) => withChosen(x as Item, c))
  return { ...item, props }
}

const draw = (item: Item, c: Json) => {
  const puck = { metadata: metadataOf(c, true), isEditing: false, renderDropZone: () => null, dragRef: null }
  return renderToString(renderBlock(withChosen(item, c) as never, components, puck) as never)
}

/** (name, fixture, tree): the fixtures' own trees, then `product_extra_trees.json`. */
const CASES: [string, string, Item][] = [
  'page_multi',
  'page_soldout',
  'page_preorder',
  'page_unpriced',
  'page_notsold',
  'looks',
  'looks_novariant',
].map((f) => [`fixture-${f}`, f, fixture(f).item as Item])
const extra = JSON.parse(readFileSync(`${dir}/product_extra_trees.json`, 'utf8')) as [string, string, Item][]
CASES.push(...extra)

const results = CASES.map(([name, base, item]) => ({ name, base, item, html: draw(item, fixture(base)) }))
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
