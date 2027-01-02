/**
 * Exact-HTML cases for the account's Points page (`/account/points`) on a Blocks theme (Rust
 * `render/account/points.rs`): React's own `PointsPage`
 * (`app/-s/[storeId]/account/(signed-in)/points/page.tsx`) inside its `SignedInLayout`, async
 * components awaited in place, then `renderToString`.
 *
 * Each case is the page's inputs for a shopper outside the program (`loyaltyViewFor` has no
 * member: Rust hands the member's page back): the shopper, the query (`show`), the checkout
 * branding, the store's time zone, the app's numbers and `shopperPoints`'s answer (the summary,
 * the birthday and the newest lines, `expiresOn` already a store-time day). Rust reads the same
 * from the database.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-points.tsx <account_points_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import PointsPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/points/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_points.tsx <account_points_cases.json>')

type Entry = {
  id: string
  source: string
  status: string
  points: number
  orderNumber: number | null
  expiresOn: string | null
  availableAt: string
  createdAt: string
}
type Case = {
  name: string
  query: Record<string, string | string[]>
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Record<string, unknown>
  timeZone: string
  loyalty: {
    account: true
    settings: { pointsPer100: number; reviewPoints: number; birthdayPoints: number; expiryMonths: number }
  }
  points: {
    points: number
    expiringSoon: { points: number; lastDay: string } | null
    pendingPoints: number
    birthday: string | null
    entries: Entry[]
  }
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
const settings = { pointsPer100: 1, reviewPoints: 25, birthdayPoints: 100, expiryMonths: 12 }
const loyalty = { account: true as const, settings }
const none = { points: 0, expiringSoon: null, pendingPoints: 0, birthday: null, entries: [] as Entry[] }

/** `n` lines a day apart, newest first. */
function lines(n: number): Entry[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    source: i % 2 ? 'order' : 'redemption',
    status: 'credited',
    points: i % 2 ? 120 + i : -(50 + i),
    orderNumber: i % 2 ? 1000 + i : null,
    expiresOn: i % 2 ? '2027-12-31' : null,
    availableAt: new Date(Date.UTC(2026, 11, 30, 18, 45) - i * 86_400_000).toISOString(),
    createdAt: new Date(Date.UTC(2026, 11, 30, 18, 45) - i * 86_400_000).toISOString(),
  }))
}

const at = '2026-12-20T18:45:00.000Z'
const line = (id: string, source: string, points: number, more: Partial<Entry> = {}): Entry => ({
  id,
  source,
  status: 'credited',
  points,
  orderNumber: null,
  expiresOn: null,
  availableAt: at,
  createdAt: at,
  ...more,
})

const cases: Case[] = [
  { name: 'empty', query: {}, me, branding, timeZone: 'Asia/Kolkata', loyalty, points: none },
  {
    name: 'every-source',
    query: {},
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    loyalty,
    points: {
      points: 123456,
      expiringSoon: { points: 1, lastDay: '2027-01-15' },
      pendingPoints: 40,
      birthday: '03-12',
      entries: [
        line('a', 'order', 250, { orderNumber: 2441, expiresOn: '2027-12-31' }),
        line('b', 'order', 10, { status: 'pending', availableAt: '2027-01-10T04:00:00.000Z' }),
        line('c', 'order', 30, { status: 'cancelled', orderNumber: 2440 }),
        line('d', 'reversal', -30, { orderNumber: 2440 }),
        line('e', 'reversal', -5),
        line('f', 'review', 25),
        line('g', 'birthday', 100, { createdAt: '2026-03-11T19:00:00.000Z' }),
        line('h', 'adjustment', 500),
        line('i', 'adjustment', -200),
        line('j', 'rule', 0),
      ],
    },
  },
  {
    name: 'more-sources-phone-new-york',
    query: {},
    me: { id: 'c2', email: null, name: null, phone: '+919876543210' },
    branding: { ...branding, accent: '#0F766E', button: '#111827', corners: 'sharp', font: 'inter' },
    timeZone: 'America/New_York',
    loyalty: { account: true, settings: { pointsPer100: 5, reviewPoints: 0, birthdayPoints: 0, expiryMonths: 1 } },
    points: {
      points: 1,
      expiringSoon: { points: 100000, lastDay: '2027-02-01' },
      pendingPoints: 1,
      birthday: '12-01',
      entries: [
        line('k', 'redemption', -100, { createdAt: '2026-03-08T06:30:00.000Z' }),
        line('l', 'redemption_refund', 100),
        line('m', 'referral', 50),
        line('n', 'expiry', -20),
        line('o', 'import', 70),
        line('p', 'reset', -70),
        line('q', 'order', 1, { orderNumber: null }),
      ],
    },
  },
  {
    name: 'no-ways-no-expiry',
    query: {},
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    loyalty: { account: true, settings: { pointsPer100: 0, reviewPoints: 0, birthdayPoints: 0, expiryMonths: 0 } },
    points: none,
  },
  {
    name: 'review-only-expiry-off-birthday-form',
    query: {},
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    loyalty: { account: true, settings: { pointsPer100: 0, reviewPoints: 1, birthdayPoints: 1, expiryMonths: 0 } },
    points: { ...none, points: 1 },
  },
  { name: 'eleven-lines-show-older', query: {}, me, branding, timeZone: 'Asia/Kolkata', loyalty, points: { ...none, entries: lines(11) } },
  { name: 'exactly-ten', query: {}, me, branding, timeZone: 'Asia/Kolkata', loyalty, points: { ...none, entries: lines(10) } },
  { name: 'show-15-of-30', query: { show: '15' }, me, branding, timeZone: 'Asia/Kolkata', loyalty, points: { ...none, entries: lines(30) } },
  { name: 'show-junk', query: { show: 'lots' }, me, branding, timeZone: 'Asia/Kolkata', loyalty, points: { ...none, entries: lines(12) } },
  { name: 'show-over-max', query: { show: '250' }, me, branding, timeZone: 'Asia/Kolkata', loyalty, points: { ...none, entries: lines(205) } },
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
  g.__acct = { ...c, path: '/account/points' } as Case
  const params = Promise.resolve({ storeId: 'store' })
  const page = await PointsPage({ params, searchParams: Promise.resolve(c.query) })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
