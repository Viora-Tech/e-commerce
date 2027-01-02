/**
 * Exact-HTML cases for the account's return request form (`/account/orders/<n>/return`) on a
 * Blocks theme (Rust `render/account/forms.rs`, `return_html`): React's own `AccountReturnPage`
 * (`app/-s/[storeId]/account/(signed-in)/orders/[number]/return/page.tsx`, `ReturnForm`) inside
 * its `SignedInLayout` (`AccountFrame`, `AccountNav`), async components awaited in place, then
 * `renderToString`.
 *
 * Each case is what the page reads: the signed-in shopper, the checkout branding, the store's time
 * zone, `getCustomerOrder`'s number and `orderReturnState` (the policy's reasons, custom reasons
 * and exchanges switch; the window's close and each line's `returnable` / `why`; the lines'
 * titles and pictures). Rust reads the same from the database and must write the same bytes.
 * The form's server actions are stubs (nothing uploads or posts while drawing).
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-return.tsx <account_return_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import AccountReturnPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/orders/[number]/return/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_return.tsx <account_return_cases.json>')

type Json = Record<string, unknown>
type Line = { id: string; title: string; variantTitle: string | null; imageUrl: string | null }
type Case = {
  name: string
  path: string
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Json
  timeZone: string
  loyalty?: { account: boolean }
  order: { number: number }
  returns: {
    policy: { reasons: string[]; customReasons: string[]; exchanges: boolean }
    eligibility: {
      open: boolean
      closesAt: string | null
      lines: { lineId: string; returnable: number; why: string }[]
    }
    lines: Line[]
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

function line(n: number, over: Partial<Line> = {}): Line {
  return {
    id: `l${n}`,
    title: `Claw Aquila ${n}`,
    variantTitle: 'Default',
    imageUrl: `https://cdn.shop.in/p/${n}.jpg?w=400&h=400`,
    ...over,
  }
}

const defaults = ['damaged', 'wrong_item', 'not_as_described', 'quality', 'other']

function kase(name: string, over: Partial<Case['returns']> & { number?: number } = {}): Case {
  const number = over.number ?? 2441
  return {
    name,
    path: `/account/orders/${number}/return`,
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    order: { number },
    returns: {
      policy: over.policy ?? { reasons: defaults, customReasons: [], exchanges: false },
      eligibility: over.eligibility ?? {
        open: true,
        closesAt: '2026-12-31T09:12:00.000Z',
        lines: [{ lineId: 'l1', returnable: 1, why: 'ok' }],
      },
      lines: over.lines ?? [line(1)],
    },
  }
}

const cases: Case[] = [
  // One item, the default reasons, no swap form: the "say so in the note" line.
  kase('one-item'),
  // Every kind of line: several units, a size, no picture, a gift card, one not shipped, one
  // already going back; the store's own reasons before "Something else"; a swap form elsewhere.
  kase('mixed-lines', {
    policy: {
      reasons: ['damaged', 'wrong_item', 'size', 'changed_mind', 'other'],
      customReasons: ['Too loud', 'Box "crushed" <badly> & torn'],
      exchanges: true,
    },
    eligibility: {
      open: true,
      closesAt: '2027-01-02T20:00:00.000Z',
      lines: [
        { lineId: 'l1', returnable: 3, why: 'ok' },
        { lineId: 'l2', returnable: 0, why: 'gift_card' },
        { lineId: 'l3', returnable: 0, why: 'not_shipped' },
        { lineId: 'l4', returnable: 0, why: 'already_returning' },
        { lineId: 'l5', returnable: 1, why: 'ok' },
      ],
    },
    lines: [
      line(1, { variantTitle: 'Large / Black' }),
      line(2, { title: 'Gift card', imageUrl: null, variantTitle: null }),
      line(3, { variantTitle: 'Default' }),
      line(4, { title: 'Pad <XL> & "Pro"', variantTitle: 'XL' }),
      line(5, { imageUrl: null }),
    ],
  }),
  // A line the page knows no window answer for (`not_shipped` by default), Points in the nav.
  { ...kase('unknown-line', {
    number: 7,
    eligibility: { open: true, closesAt: '2026-12-31T18:29:59.999Z', lines: [{ lineId: 'l1', returnable: 2, why: 'ok' }] },
    lines: [line(1), line(9)],
  }), loyalty: { account: true } },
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
  const page = await AccountReturnPage({ params })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
