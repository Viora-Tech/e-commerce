/**
 * Exact-HTML cases for the account's exchange form (`/account/orders/<n>/exchange`) on a Blocks
 * theme (Rust `render/account/forms.rs`, `exchange_html`): React's own `AccountExchangePage`
 * (`app/-s/[storeId]/account/(signed-in)/orders/[number]/exchange/page.tsx`, `ExchangeForm` with
 * `SwapPicker` and `SendBackFields`) inside its `SignedInLayout`, async components awaited in
 * place, then `renderToString`.
 *
 * Each case is what the page reads: the signed-in shopper, the checkout branding, the store's
 * time zone, `getCustomerOrder` (number, address, the lines' prices and product handles),
 * `exchangeState` (window, fee, each swappable line with its options and variants),
 * `orderReturnState` (the exchange rules `sendWhen` / `holdDays`, whether a return is still open),
 * `exchangesUsed` and `listAddresses`. Rust reads the same and must write the same bytes. The
 * form's server action is a stub (nothing posts while drawing).
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-exchange.tsx <account_exchange_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import AccountExchangePage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/orders/[number]/exchange/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_exchange.tsx <account_exchange_cases.json>')

type Json = Record<string, unknown>
type Variant = {
  variantId: string
  title: string
  values: string[]
  free: number | null
  soldOut: boolean
  current: boolean
}
type Line = {
  lineId: string
  title: string
  variantTitle: string | null
  imageUrl: string | null
  productId: string
  returnable: number
  options: string[]
  variants: Variant[]
}
type Address = {
  id: string
  name: string
  line1: string
  line2: string | null
  city: string
  stateCode: string
  pincode: string
  phone: string
}
type Case = {
  name: string
  path: string
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Json
  timeZone: string
  loyalty?: { account: boolean }
  order: {
    number: number
    address: Omit<Address, 'id'> | null
    lines: { id: string; unitPricePaise: number; productHandle: string | null }[]
  }
  exchange: { open: boolean; why: string; closesAt: string | null; feePaise: number; lines: Line[] }
  used: number
  returns: {
    policy: { exchange: { sendWhen: string; holdDays: number } }
    eligibility: { open: boolean; closesAt: string | null }
  }
  addresses: Address[]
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
const me = { id: 'c1', email: 'asha@shop.in', name: 'Asha Rao', phone: null }
const address = {
  name: 'Asha Rao',
  line1: '12 MG Road',
  line2: null,
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560001',
  phone: '+919876543210',
}
const saved: Address[] = [
  { id: 'a1', ...address, line2: 'Near "Big" <Bazaar> & Co', isDefault: true } as Address,
  { id: 'a2', name: 'Office', line1: '4th floor, Tower B', line2: null, city: 'Gurugram', stateCode: 'HR', pincode: '122002', phone: '+919811111111' },
]

const v = (id: string, values: string[], over: Partial<Variant> = {}): Variant => ({
  variantId: id,
  title: values.join(' / '),
  values,
  free: 5,
  soldOut: false,
  current: false,
  ...over,
})

function kase(name: string, over: Partial<Omit<Case, 'order'>> & { order?: Partial<Case['order']> } = {}): Case {
  const number = over.order?.number ?? 2441
  return {
    name,
    path: `/account/orders/${number}/exchange`,
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    used: 0,
    addresses: [],
    ...over,
    order: {
      number,
      address,
      lines: [{ id: 'l1', unitPricePaise: 249900, productHandle: 'claw-aquila' }],
      ...over.order,
    },
    exchange: over.exchange ?? {
      open: true,
      why: 'ok',
      closesAt: '2027-01-03T09:12:00.000Z',
      feePaise: 0,
      lines: [
        {
          lineId: 'l1',
          title: 'Claw Aquila',
          variantTitle: 'S',
          imageUrl: 'https://cdn.shop.in/p/1.jpg?w=400&h=400',
          productId: 'p1',
          returnable: 1,
          options: ['Size'],
          variants: [
            v('v1', ['S'], { current: true }),
            v('v2', ['M']),
            v('v3', ['L'], { free: 0, soldOut: true }),
          ],
        },
      ],
    },
    returns: over.returns ?? {
      policy: { exchange: { sendWhen: 'arrives', holdDays: 7 } },
      eligibility: { open: false, closesAt: null },
    },
  }
}

const cases: Case[] = [
  // One line, one option, a sold-out size; the first exchange free; no return open.
  kase('one-line-free'),
  // Two lines (a choice of item), the first with 3 units ("How many?"), size and colour; a fee
  // after one exchange; a return still open (the outcome card); saved addresses; sent straight away.
  kase('two-lines-fee', {
    used: 1,
    addresses: saved,
    order: {
      lines: [
        { id: 'l1', unitPricePaise: 249900, productHandle: 'claw-aquila' },
        { id: 'l2', unitPricePaise: 99900, productHandle: null },
      ],
    },
    exchange: {
      open: true,
      why: 'ok',
      closesAt: '2027-01-02T20:00:00.000Z',
      feePaise: 9900,
      lines: [
        {
          lineId: 'l1',
          title: 'Claw Aquila <Pro> & "Max"',
          variantTitle: 'M / Black',
          imageUrl: null,
          productId: 'p1',
          returnable: 3,
          options: ['Size', 'Colour'],
          variants: [
            v('v1', ['M', 'Black'], { current: true }),
            v('v2', ['L', 'Black']),
            v('v3', ['M', 'White'], { free: 0, soldOut: true }),
            v('v4', ['L', 'White'], { free: null }),
            v('v5', ['XL', 'Black'], { free: 0, soldOut: true }),
          ],
        },
        {
          lineId: 'l2',
          title: 'Glass pad',
          variantTitle: 'Default',
          imageUrl: 'https://cdn.shop.in/p/2.jpg',
          productId: 'p2',
          returnable: 1,
          options: [],
          variants: [v('v6', ['Default Title'], { current: true }), v('v7', ['Midnight blue'])],
        },
      ],
    },
    returns: {
      policy: { exchange: { sendWhen: 'straight_away', holdDays: 1 } },
      eligibility: { open: true, closesAt: '2026-12-31T09:12:00.000Z' },
    },
  }),
  // Free after one used; no address on the order (the saved list shows); colour only, picked
  // up first; Points in the nav.
  {
    ...kase('free-after-used-no-address', {
      used: 1,
      addresses: saved,
      order: { number: 7, address: null },
      exchange: {
        open: true,
        why: 'ok',
        closesAt: '2026-12-31T18:29:59.999Z',
        feePaise: 0,
        lines: [
          {
            lineId: 'l1',
            title: 'Claw Aquila',
            variantTitle: null,
            imageUrl: 'https://cdn.shop.in/p/1.jpg',
            productId: 'p1',
            returnable: 2,
            options: ['Colour'],
            variants: [v('v1', ['Black'], { current: true }), v('v2', ['Pink'], { soldOut: true, free: 0 })],
          },
        ],
      },
      returns: {
        policy: { exchange: { sendWhen: 'picked_up', holdDays: 7 } },
        eligibility: { open: false, closesAt: null },
      },
    }),
    loyalty: { account: true },
  },
]

const g = globalThis as { __acct?: Case }

/** The tree with every async component awaited in its place (`AccountFrame`). */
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
  const params = Promise.resolve({ storeId: 'store', number: String(c.order.number) })
  const page = await AccountExchangePage({ params })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
