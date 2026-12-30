/**
 * Exact-HTML cases for the Blocks buy box's Quantity breaks cards in a market (Rust
 * `blocks/product_breaks.rs` `cards`): each `product_breaks_*.html` case of
 * apps/storefront-rs/src/pages/render/blocks/testdata, priced in a few markets (a rate with each
 * rounding, a three-digit currency, yen, and a catalog's fixed price on one variant). The HTML is
 * React's `renderToString` of `QuantityBreakCards` inside `MoneyFormatProvider` with the market's
 * `pricing`. Variant ids become UUIDs (fixed prices are keyed by them); the case written out
 * carries the new ids.
 *
 * Run a copy next to a copy of packages/blocks/src (`./src/`) with a tsconfig whose `paths` name
 * React and the workspace packages, as for `gen_blocks_cart.tsx`:
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' <this file> > <dir>/gen-breaks-market.tsx
 *   cd <dir> && bun --no-env-file gen-breaks-market.tsx <testdata dir> <out.json>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { MarketPricing } from '@commerce/money'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import MoneyFormatProvider from '../../../../packages/blocks/src/components/money-format-provider'
import QuantityBreakCards from '../../../../packages/blocks/src/components/quantity-breaks/quantity-break-cards'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) throw new Error('usage: gen-breaks-market.tsx <testdata dir> <out.json>')

type Json = Record<string, any>

const uuid = (i: number) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`

const MARKETS: { name: string; pricing: (ids: string[]) => MarketPricing }[] = [
  { name: 'aed_x99', pricing: () => ({ currency: 'AED', rate: 0.0431, adjustmentBp: 0, rounding: 'x99' }) },
  { name: 'kwd', pricing: () => ({ currency: 'KWD', rate: 0.0037, adjustmentBp: 1000, rounding: 'none' }) },
  { name: 'jpy_whole', pricing: () => ({ currency: 'JPY', rate: 1.78, adjustmentBp: 0, rounding: 'whole' }) },
  { name: 'usd_none', pricing: () => ({ currency: 'USD', rate: 0.0119, adjustmentBp: -250, rounding: 'none' }) },
  {
    name: 'aed_fixed',
    pricing: (ids) => ({
      currency: 'AED',
      rate: 0.0431,
      adjustmentBp: 0,
      rounding: 'x99',
      fixedMinor: ids[0] ? { [ids[0]]: 12_345 } : {},
    }),
  },
]

const results: Json[] = []
for (const file of readdirSync(dir).filter((f) => /^product_breaks_.*\.html$/.test(f)).sort()) {
  const text = readFileSync(`${dir}/${file}`, 'utf8')
  const head = text.slice('<!--CASE '.length, text.indexOf('-->\n'))
  const original = JSON.parse(head) as Json
  if (!original.deal) continue
  const name = file.replace(/^product_breaks_|\.html$/g, '')
  const c = structuredClone(original)
  const map = new Map<string, string>()
  c.product.variants.forEach((v: Json, i: number) => {
    map.set(v.id, uuid(i))
    v.id = uuid(i)
  })
  const variants = c.product.variants.map((v: Json) => ({
    id: v.id,
    title: v.title,
    pricePaise: v.pricePaise ?? 0,
    cap: v.available > 0 && v.available < 999 ? v.available : null,
    purchasable: v.purchasable === true && v.pricePaise !== null,
    optionValueIds: v.optionValueIds,
  }))
  const first = variants.find((v: Json) => v.purchasable) ?? variants[0]
  const product = {
    id: c.product.id,
    title: c.product.title,
    firstVariantId: first?.id,
    options: c.product.options,
    variants,
  }
  const purchasable = variants.filter((v: Json) => v.purchasable).map((v: Json) => v.id)
  for (const m of MARKETS) {
    const pricing = m.pricing(purchasable)
    const html = renderToString(
      createElement(
        MoneyFormatProvider,
        { format: null, pricing },
        createElement(QuantityBreakCards, { deal: c.deal, product, look: c.look, theme: c.theme } as never),
      ),
    )
    results.push({ name: `${name}:${m.name}`, case: c, pricing, html })
  }
}
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
