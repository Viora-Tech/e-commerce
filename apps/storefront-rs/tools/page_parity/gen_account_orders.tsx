/**
 * Exact-HTML cases for the account's Orders page (`/account`) on a Blocks theme (Rust
 * `render/account/`): React's own `OrdersPage` (`app/-s/[storeId]/account/(signed-in)/page.tsx`)
 * inside its `SignedInLayout` (the `account` template's `MainAccount`: `AccountFrame`, the
 * `AccountNav` and the page), each awaited with its data given, async components awaited in
 * place, then `renderToString`. That is what the storefront layout's `<main>` holds when the
 * template is the default one (a lone `MainAccount` with no section settings: `framedFlow` draws
 * no frame, `PageStyles` hoists into the head).
 *
 * Each case is the page's inputs: the signed-in shopper, the tab asked for, the checkout branding
 * (`storeCheckoutLook`), the store's time zone, the store credit to spend, whether the Reviews app
 * is on, the reviews already written and `listCustomerOrders`' answer, and with the Loyalty points
 * app (`loyalty`) its two account switches, whether the program is live, the member's points (null:
 * outside the program) and the rewards with each one's `rewardBlock`. Rust reads the same inputs
 * from the database and must write the same bytes.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to a copy of
 * apps/storefront/src (`./sf/`) and of packages/core/src/{checkout/branding-vars.ts,
 * theme/contrast.ts, theme/fonts.ts} (`./core/`) and packages/{blocks/src/money.ts, money/src}
 * (`./money/`), with a tsconfig whose `paths` name React, React DOM and Next (any installed
 * copy), `@/*` → `./sf/*`, and stubs (each a few lines reading `globalThis.__acct`, the case
 * being drawn) for: next/navigation (usePathname → '/account', redirect throws),
 * @commerce/core (listCustomerOrders, installedApps, loyaltyState, spendableStoreCredit,
 * storeCheckoutLook), @commerce/blocks (formatPaise from money.ts), @commerce/blocks/loyalty
 * (the real `loyalty-math.ts`),
 * @commerce/plugin-reviews/{schema,settings}, drizzle-orm, @/lib/{customer-session, db,
 * loyalty-view, seo, store-context, account, template-render (→ renderers.MainAccount()),
 * account-actions}. `tools/page_parity/account_stubs/` holds them.
 *
 *   sed 's#../../../storefront/src/#./sf/#' <this file> > <dir>/gen-account-orders.tsx
 *   cd <dir> && bun --no-env-file gen-account-orders.tsx <account_orders_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import OrdersPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_orders.tsx <account_orders_cases.json>')

type Picture = { url: string; alt: string | null }
type Order = {
  id: string
  number: number
  placedAt: string
  status: string
  paymentStatus: string
  fulfillmentStatus: string
  totalPaise: number
  itemCount: number
  payment: string
  shipment: string
  firstImage: Picture | null
  thumbnails: Picture[]
  firstTitle: string | null
  productCount: number
  openRequest: boolean
}
type Me = { id: string; email: string | null; name: string | null; phone: string | null }
type Reward = {
  id: string
  type: string
  pointsCost: number
  minPoints: number | null
  block: string | null
}
type Loyalty = {
  /** Placements → Customer accounts → Account page (the nav's Points entry). */
  account: boolean
  /** Placements → Loyalty status (the points card). */
  accountStatus: boolean
  live: boolean
  member: { points: number } | null
  rewards: Reward[]
}
type Case = {
  name: string
  tab: string | null
  me: Me
  branding: Record<string, unknown>
  timeZone: string
  creditPaise: number
  reviewsOn: boolean
  written: { orderId: string; productId: string }[]
  orders: Order[]
  loyalty?: Loyalty
}

const branding = {
  logo: null,
  accent: '#6C3BAA',
  button: '#6C3BAA',
  font: 'plus-jakarta-sans',
  corners: 'soft',
  summary: { kind: 'solid', colour: '#FFFFFF', image: null },
  trustBadges: true,
}
const me: Me = { id: 'c1', email: 'asha@shop.in', name: 'Asha Rao', phone: null }
const pic = (n: number): Picture => ({
  url: `https://cdn.shop.in/p/${n}.jpg?w=400&h=400`,
  alt: n % 2 ? `Mouse "${n}" & pad` : null,
})

let seq = 0
function order(over: Partial<Order>): Order {
  seq += 1
  return {
    id: `o${seq}`,
    number: 1000 + seq,
    placedAt: '2026-12-20T18:45:00.000Z',
    status: 'open',
    paymentStatus: 'paid',
    fulfillmentStatus: 'unfulfilled',
    totalPaise: 249900 + seq * 1001,
    itemCount: 1,
    payment: 'paid',
    shipment: 'unfulfilled',
    firstImage: pic(seq),
    thumbnails: [pic(seq)],
    firstTitle: `Claw Aquila ${seq}`,
    productCount: 1,
    openRequest: false,
    ...over,
  }
}

const processing = order({})
const transit = order({ shipment: 'in_transit', fulfillmentStatus: 'shipped', productCount: 3 })
const out4delivery = order({
  shipment: 'out_for_delivery',
  payment: 'cod',
  paymentStatus: 'pending',
  productCount: 2,
  thumbnails: [],
})
const pending = order({
  payment: 'pending',
  paymentStatus: 'pending',
  firstImage: null,
  thumbnails: [],
})
const failed = order({ payment: 'failed', paymentStatus: 'pending', firstTitle: null })
const openReturn = order({
  shipment: 'delivered',
  fulfillmentStatus: 'delivered',
  openRequest: true,
})
const rto = order({ shipment: 'rto', fulfillmentStatus: 'shipped' })
const deliveredReview = order({
  shipment: 'delivered',
  fulfillmentStatus: 'delivered',
  productCount: 2,
  placedAt: '2026-09-03T20:10:00.000Z',
})
const returned = order({
  shipment: 'rto',
  fulfillmentStatus: 'returned',
  payment: 'refunded',
  paymentStatus: 'refunded',
})
const ready = order({
  shipment: 'created',
  fulfillmentStatus: 'fulfilled',
  payment: 'partly_refunded',
})

const cases: Case[] = [
  {
    name: 'empty',
    tab: null,
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    creditPaise: 0,
    reviewsOn: false,
    written: [],
    orders: [],
  },
  {
    name: 'active-mixed',
    tab: null,
    me: { ...me, name: null },
    branding,
    timeZone: 'Asia/Kolkata',
    creditPaise: 0,
    reviewsOn: true,
    written: [],
    orders: [processing, transit, out4delivery, pending, failed, openReturn, rto, ready],
  },
  {
    name: 'completed-review-and-credit',
    tab: 'completed',
    me,
    branding: {
      ...branding,
      accent: '#FFE600',
      button: '#0A0A0A',
      corners: 'round',
      font: 'inter',
    },
    timeZone: 'Asia/Kolkata',
    creditPaise: 123456,
    reviewsOn: true,
    written: [{ orderId: deliveredReview.id, productId: 'p1' }],
    orders: [deliveredReview, returned, processing],
  },
  {
    name: 'completed-tab-empty',
    tab: 'completed',
    me: { id: 'c2', email: null, name: '<Ravi> & "co"', phone: '+91 98765 43210' },
    branding: {
      ...branding,
      corners: 'sharp',
      summary: { kind: 'image', colour: '#F4F4F4', image: { url: 'https://cdn.shop.in/b.jpg' } },
    },
    timeZone: 'America/New_York',
    creditPaise: 5,
    reviewsOn: false,
    written: [],
    orders: [transit, ready],
  },
  {
    name: 'tab-other-word',
    tab: 'Completed',
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    creditPaise: 0,
    reviewsOn: false,
    written: [],
    orders: [returned, transit],
  },
]

let rid = 0
const reward = (pointsCost: number, block: string | null, over: Partial<Reward> = {}): Reward => {
  rid += 1
  return { id: `r${rid}`, type: 'fixed_amount_off', pointsCost, minPoints: null, block, ...over }
}
const loyalty = (over: Partial<Loyalty>): Loyalty => ({
  account: true,
  accountStatus: true,
  live: true,
  member: { points: 0 },
  rewards: [],
  ...over,
})
const plain = { tab: null, me, branding, timeZone: 'Asia/Kolkata', reviewsOn: false, written: [] }

cases.push(
  {
    ...plain,
    name: 'loyalty-zero-points',
    creditPaise: 0,
    orders: [processing],
    loyalty: loyalty({ member: { points: 0 }, rewards: [reward(100, 'points')] }),
  },
  {
    // Some points: two rewards ready, one short of points, one for a higher tier, a custom
    // amount whose least is out of reach; store credit below it.
    ...plain,
    name: 'loyalty-some-points',
    creditPaise: 123400,
    orders: [transit],
    loyalty: loyalty({
      member: { points: 1234 },
      rewards: [
        reward(100, null),
        reward(500, null, { type: 'free_shipping' }),
        reward(5000, 'points'),
        reward(200, 'tier'),
        reward(100, null, { type: 'custom_amount_off', minPoints: 1500 }),
        reward(300, 'sold_out'),
      ],
    }),
  },
  {
    // One point left of an expiring lot, one reward ready, in the plural nowhere.
    ...plain,
    name: 'loyalty-expiring-one-point',
    creditPaise: 0,
    orders: [],
    loyalty: loyalty({ member: { points: 1 }, rewards: [reward(1, null)] }),
  },
  {
    // No tiers, many points (en-IN grouping), nothing to claim.
    ...plain,
    name: 'loyalty-no-tiers-lakh',
    creditPaise: 0,
    orders: [ready],
    loyalty: loyalty({ member: { points: 100000 }, rewards: [] }),
  },
  {
    ...plain,
    name: 'loyalty-card-off',
    creditPaise: 0,
    orders: [processing],
    loyalty: loyalty({ accountStatus: false, member: { points: 50 } }),
  },
  {
    ...plain,
    name: 'loyalty-nav-off-card-on',
    creditPaise: 0,
    orders: [processing],
    loyalty: loyalty({
      account: false,
      member: { points: 7 },
      rewards: [reward(5, null), reward(7, null)],
    }),
  },
  {
    ...plain,
    name: 'loyalty-paused',
    creditPaise: 0,
    orders: [processing],
    loyalty: loyalty({ live: false, member: { points: 50 } }),
  },
  {
    // Outside the program (an excluded tag): no member, no card; the nav still has Points.
    ...plain,
    name: 'loyalty-not-a-member',
    creditPaise: 0,
    orders: [processing],
    loyalty: loyalty({ member: null }),
  },
)

// Buy again: a cancelled order, and a delivered one with nothing left to review (Reviews off).
const cancelled = order({ status: 'cancelled', payment: 'pending', paymentStatus: 'pending' })
const deliveredDone = order({ shipment: 'delivered', fulfillmentStatus: 'delivered' })
cases.push({
  ...plain,
  name: 'completed-buy-again',
  tab: 'completed',
  creditPaise: 0,
  orders: [cancelled, deliveredDone, returned, processing],
})

const g = globalThis as { __acct?: Case }

/** The tree with every async component awaited in its place (`AccountFrame`, the page itself). */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve))
  if (!isValidElement(node)) return node
  const { type, props } = node as { type: unknown; props: Record<string, unknown> }
  if (typeof type === 'function' && type.constructor.name === 'AsyncFunction') {
    return resolve(await (type as (p: unknown) => Promise<ReactNode>)(props))
  }
  if (!('children' in props)) return node
  return {
    ...node,
    props: { ...props, children: await resolve(props.children as ReactNode) },
  } as ReactNode
}

const rows = []
for (const c of cases) {
  g.__acct = c
  const params = Promise.resolve({ storeId: 'store' })
  const page = await OrdersPage({
    params,
    searchParams: Promise.resolve(c.tab === null ? {} : { tab: c.tab }),
  })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
