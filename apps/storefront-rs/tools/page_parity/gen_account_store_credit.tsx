/**
 * Exact-HTML cases for the account's Store credit page (`/account/store-credit`) on a Blocks
 * theme (Rust `render/account/store_credit.rs`): React's own `StoreCreditPage`
 * (`app/-s/[storeId]/account/(signed-in)/store-credit/page.tsx`) inside its `SignedInLayout`,
 * async components awaited in place, then `renderToString`.
 *
 * Each case is the page's inputs: the signed-in shopper, the query (`show`), the checkout
 * branding, the store's time zone and `shopperStoreCredit`'s answer (the balance and the newest
 * lines, `expiresOn` already a store-time day). Rust reads the same from the database.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-store-credit.tsx <account_store_credit_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import StoreCreditPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/store-credit/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_store_credit.tsx <account_store_credit_cases.json>')

type Entry = {
  id: string
  amountPaise: number
  kind: string
  orderNumber: number | null
  createdAt: string
  expiresOn: string | null
}
type Case = {
  name: string
  query: Record<string, string | string[]>
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Record<string, unknown>
  timeZone: string
  credit: { balancePaise: number; entries: Entry[] }
  loyalty?: { account: boolean }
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

/** `n` lines a day apart, newest first, alternating spends and refunds. */
function lines(n: number): Entry[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    amountPaise: i % 2 ? 50000 + i : -(20000 + i),
    kind: i % 2 ? 'refund' : 'payment',
    orderNumber: 1000 + i,
    createdAt: new Date(Date.UTC(2026, 11, 30 - (i % 28), 18, 45) - i * 86_400_000).toISOString(),
    expiresOn: null,
  }))
}

const cases: Case[] = [
  {
    name: 'empty',
    query: {},
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    credit: { balancePaise: 0, entries: [] },
  },
  {
    name: 'every-kind',
    query: {},
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    credit: {
      balancePaise: 12345678,
      entries: [
        { id: 'a', amountPaise: -25000, kind: 'payment', orderNumber: 2441, createdAt: '2026-12-20T18:45:00.000Z', expiresOn: null },
        { id: 'b', amountPaise: -1000, kind: 'payment', orderNumber: null, createdAt: '2026-12-20T18:15:00.000Z', expiresOn: null },
        { id: 'c', amountPaise: 99900, kind: 'refund', orderNumber: 2440, createdAt: '2026-12-19T06:00:00.000Z', expiresOn: '2027-03-31' },
        { id: 'd', amountPaise: 5000, kind: 'refund', orderNumber: null, createdAt: '2026-12-18T06:00:00.000Z', expiresOn: null },
        { id: 'e', amountPaise: 20000, kind: 'release', orderNumber: 2439, createdAt: '2026-12-17T06:00:00.000Z', expiresOn: null },
        { id: 'f', amountPaise: 20000, kind: 'release', orderNumber: null, createdAt: '2026-12-16T06:00:00.000Z', expiresOn: null },
        { id: 'g', amountPaise: -3000, kind: 'expiry', orderNumber: null, createdAt: '2026-12-15T06:00:00.000Z', expiresOn: null },
        { id: 'h', amountPaise: 4000, kind: 'loyalty', orderNumber: null, createdAt: '2026-09-04T06:05:00.000Z', expiresOn: '2027-09-04' },
        { id: 'i', amountPaise: -4000, kind: 'loyalty', orderNumber: null, createdAt: '2026-06-01T06:00:00.000Z', expiresOn: null },
        { id: 'j', amountPaise: 150000, kind: 'manual', orderNumber: null, createdAt: '2026-05-01T06:00:00.000Z', expiresOn: '2026-05-31' },
      ],
    },
  },
  {
    name: 'adjust-down-loyalty-nav-phone-new-york',
    query: {},
    me: { id: 'c2', email: null, name: null, phone: '+919876543210' },
    branding: { ...branding, accent: '#0F766E', button: '#111827', corners: 'sharp', font: 'inter' },
    timeZone: 'America/New_York',
    credit: {
      balancePaise: 5,
      entries: [
        { id: 'k', amountPaise: -7500, kind: 'adjustment', orderNumber: null, createdAt: '2026-03-08T06:30:00.000Z', expiresOn: null },
        { id: 'l', amountPaise: 7505, kind: 'gift_card', orderNumber: null, createdAt: '2026-11-01T05:30:00.000Z', expiresOn: '2026-11-30' },
      ],
    },
    loyalty: { account: true },
  },
  { name: 'eleven-lines-show-older', query: {}, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(11) } },
  { name: 'exactly-ten', query: {}, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(10) } },
  { name: 'show-15-of-30', query: { show: '15' }, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(30) } },
  { name: 'show-junk', query: { show: 'lots' }, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(12) } },
  { name: 'show-twice', query: { show: ['20', '10'] }, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(25) } },
  { name: 'show-over-max', query: { show: '250' }, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(205) } },
  { name: 'show-195', query: { show: '195' }, me, branding, timeZone: 'Asia/Kolkata', credit: { balancePaise: 100, entries: lines(205) } },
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
  g.__acct = { ...c, path: '/account/store-credit' } as Case
  const params = Promise.resolve({ storeId: 'store' })
  const page = await StoreCreditPage({ params, searchParams: Promise.resolve(c.query) })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
