/**
 * Cases for the Blocks product page's Accessories (`KitAddOns`) when accessories sell on
 * pre-order (Rust `blocks/product_below_data.rs::add_on_variant` and
 * `product_below_parts.rs::add_ons_html`). Each case is an accessory product as the database
 * holds it (pre-order switch, limit, own fields, campaign, launch, sold here) and its variants
 * (price, stock, tracking, pre-order override). The script works out what `accessoriesFor`
 * (apps/storefront/src/lib/accessories.ts) keeps of it: each variant's `purchasable`
 * (`soldHere && pricePaise != null && sellsNow(p, v, campaign)`, the campaign only when
 * `campaignApplies` on the online store with no market, as `storefrontCampaigns` does), and the
 * item only when some variant is purchasable. It then draws React's `KitAddOns` over the kept
 * items with `renderToString`. Output: `src/pages/render/blocks/testdata/product_below_addons_preorder.json`.
 *
 * Bun finds packages from the importing file's folder and its nearest tsconfig, so run a copy
 * (as `gen_blocks_notify.tsx` does) in a folder outside the repo (Bun loads a `.env` from the
 * working folder) that holds copies of packages/blocks/src (`./src/`), packages/core/src/preorder
 * (`./preorder/`) and apps/storefront/src/lib/{catalog,card-prices,card-swatches}.ts
 * (`./sf/lib/`), an empty `server-only` stub, and a tsconfig whose `paths` name
 * `@commerce/blocks` → `./src/index.ts`, every other `@commerce/<pkg>[/<sub>]` by an installed
 * checkout's packages/<pkg>/package.json `exports`, and `*` → that checkout's packages/blocks,
 * apps/storefront, packages/core and root node_modules:
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' \
 *       -e 's#../../../../packages/core/src/preorder/#./preorder/#' \
 *       -e 's#../../../storefront/src/lib/#./sf/lib/#' <this file> > <dir>/gen.ts
 *   cd <dir> && bun --no-env-file gen.ts <out.json>
 *
 * Nothing is read from a database: `catalog.ts` is only imported for `sellsNow`.
 */
import { writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import KitAddOns, {
  type AddOnItem,
} from '../../../../packages/blocks/src/components/blocks-kit/product-page/kit-add-ons'
import { campaignApplies } from '../../../../packages/core/src/preorder/campaigns'
import { sellsNow } from '../../../storefront/src/lib/catalog'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_blocks_addons_preorder.ts <out.json>')

type Json = Record<string, any>

type CaseVariant = {
  id: string
  title: string
  pricePaise: number | null
  mrpPaise: number | null
  onHand: number | null
  reserved: number | null
  trackInventory: boolean
  preorderOverride: Json | null
}

type CaseProduct = {
  id: string
  title: string
  soldHere: boolean
  launchAt: string | null
  preorderEnabled: boolean
  preorderLimit: number | null
  preorderOwn: string[]
  preorderButtonLabel: string
  campaign: Json | null
  variants: CaseVariant[]
}

/** Far ahead, so the saved cases stay "not launched" (the Rust test reads the clock). */
const future = '2099-01-01'

const campaignOf = (c: Json) => ({
  id: 'c1',
  name: 'Drop',
  shipDate: null,
  shipsInDays: 21,
  paymentMode: 'full',
  depositPaise: null,
  depositPercent: null,
  discountType: 'none',
  discountValue: null,
  marketIds: [],
  locationIds: [],
  mixedCart: 'together',
  soldOutInCart: 'preorder',
  design: {},
  ...c,
})

const v = (id: string, title: string, o: Partial<CaseVariant> = {}): CaseVariant => ({
  id,
  title,
  pricePaise: 49900,
  mrpPaise: 79900,
  onHand: 0,
  reserved: 0,
  trackInventory: true,
  preorderOverride: null,
  ...o,
})

const product = (id: string, title: string, o: Partial<CaseProduct>): CaseProduct => ({
  id,
  title,
  soldHere: true,
  launchAt: null,
  preorderEnabled: false,
  preorderLimit: null,
  preorderOwn: [],
  preorderButtonLabel: 'Pre-order',
  campaign: null,
  variants: [],
  ...o,
})

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** Named cases; each is the list of accessories one KitAddOns block gets. */
const cases: { name: string; products: CaseProduct[] }[] = [
  {
    name: 'accessory on pre-order, out of stock',
    products: [
      product(ID(1), 'Silver Fox skates', {
        preorderEnabled: true,
        variants: [v('a-1', 'Default Title', { onHand: 0, reserved: 0 })],
      }),
    ],
  },
  {
    name: 'pre-order on, some variants in stock, one turned off, one over its limit',
    products: [
      product(ID(2), 'Arm sleeve', {
        preorderEnabled: true,
        preorderLimit: 3,
        variants: [
          v('b-1', 'M / Black', { onHand: 0, reserved: 0, preorderOverride: { enabled: false } }),
          v('b-2', 'M / White', { onHand: 0, reserved: 2 }),
          v('b-3', 'L / Black', { onHand: 1, reserved: 4 }),
          v('b-4', 'L / White', { onHand: 5, reserved: 1 }),
          v('b-5', 'XL / Black', {
            onHand: 0,
            reserved: 6,
            preorderOverride: { limit: 10, shipDate: future },
          }),
        ],
      }),
    ],
  },
  {
    name: 'pre-order off: sold-out variants are gone, all sold out drops the item',
    products: [
      product(ID(3), 'Grip <tape> & co', {
        variants: [
          v('c-1', 'Small', { onHand: 0 }),
          v('c-2', 'Large', { onHand: 2, pricePaise: 59900 }),
        ],
      }),
      product(ID(4), 'Dot skates', { variants: [v('d-1', 'Default Title', { onHand: 0 })] }),
    ],
  },
  {
    name: 'campaign on the online store turns pre-order on; its limit, or the product keeps its own',
    products: [
      product(ID(5), 'Campaign skates', {
        campaign: campaignOf({ status: 'active', channels: ['online_store'], limit: 2, content: { buttonText: 'Reserve' } }),
        variants: [
          v('e-1', 'White', { onHand: 0, reserved: 1 }),
          v('e-2', 'Black', { onHand: 0, reserved: 2 }),
        ],
      }),
      product(ID(6), 'Campaign sleeve (own limit)', {
        preorderLimit: 5,
        preorderOwn: ['limit'],
        campaign: campaignOf({ status: 'active', channels: ['online_store', 'social'], limit: 1, marketIds: ['m-jp'], content: {} }),
        variants: [v('f-1', 'Default Title', { onHand: 0, reserved: 3 })],
      }),
    ],
  },
  {
    name: 'paused campaign, campaign on another channel, product switch off',
    products: [
      product(ID(7), 'Paused drop', {
        campaign: campaignOf({ status: 'paused', channels: ['online_store'], limit: null, content: {} }),
        variants: [v('g-1', 'Default Title', { onHand: 0 })],
      }),
      product(ID(8), 'Social-only drop', {
        campaign: campaignOf({ status: 'active', channels: ['social'], limit: null, content: {} }),
        variants: [v('h-1', 'Default Title', { onHand: 0 }), v('h-2', 'Two', { onHand: 3 })],
      }),
    ],
  },
  {
    name: 'not launched yet, not sold here, unpriced, untracked',
    products: [
      product(ID(9), 'Coming soon pad', {
        preorderEnabled: true,
        launchAt: `${future}T00:00:00.000Z`,
        variants: [v('i-1', 'Default Title', { onHand: 9 })],
      }),
      product(ID(10), 'Other catalog', {
        preorderEnabled: true,
        soldHere: false,
        variants: [v('j-1', 'Default Title', { onHand: 9 })],
      }),
      product(ID(11), 'Pre-order, one unpriced', {
        preorderEnabled: true,
        variants: [
          v('k-1', 'Unpriced', { pricePaise: null, mrpPaise: null }),
          v('k-2', 'Priced', { mrpPaise: null }),
        ],
      }),
      product(ID(12), 'Untracked', {
        variants: [v('l-1', 'Default Title', { trackInventory: false, onHand: null, reserved: null })],
      }),
    ],
  },
]

const itemOf = (p: CaseProduct): AddOnItem => {
  const campaign =
    p.campaign && campaignApplies(p.campaign as never, { marketId: undefined, channel: 'online_store' })
      ? (p.campaign as never)
      : null
  const row = {
    preorderEnabled: p.preorderEnabled,
    preorderShipDate: null,
    preorderShipsInDays: null,
    preorderLimit: p.preorderLimit,
    preorderButtonLabel: p.preorderButtonLabel,
    preorderPaymentMode: 'full' as const,
    preorderDepositPaise: null,
    preorderDepositPercent: null,
    preorderOwn: p.preorderOwn,
    launchAt: p.launchAt ? new Date(p.launchAt) : null,
  }
  return {
    id: p.id,
    title: p.title,
    image: null,
    variants: p.variants.map((x) => ({
      id: x.id,
      title: x.title,
      pricePaise: x.pricePaise,
      mrpPaise: x.mrpPaise,
      purchasable:
        p.soldHere && x.pricePaise != null && sellsNow(row, x as never, campaign),
    })),
  }
}

const result = cases.map((c) => {
  const all = c.products.map(itemOf)
  const items = all.filter((i) => i.variants.some((x) => x.purchasable))
  const html = renderToString(
    createElement(KitAddOns, { productId: 'p-main', heading: 'Complete your setup', items }),
  )
  return {
    name: c.name,
    products: c.products,
    purchasable: all.map((i) => i.variants.map((x) => x.purchasable)),
    kept: items.map((i) => i.id),
    html,
  }
})

writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`)
console.log(`${result.length} cases → ${out}`)
