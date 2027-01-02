/**
 * Exact-HTML cases for the account's "Your data" page (`/account/privacy`) on a Blocks theme (Rust
 * `render/account/privacy.rs`): React's own `PrivacyPage`
 * (`app/-s/[storeId]/account/(signed-in)/privacy/page.tsx`: `DataRequests` and `DeleteAccount` at
 * its first step) inside its `SignedInLayout`, async components awaited in place, then
 * `renderToString`.
 *
 * Each case is the page's inputs: the shopper, the checkout branding, the store's time zone and
 * `customerDataRequests`'s answer (newest first). Rust reads the same from the database.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-privacy.tsx <account_privacy_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import PrivacyPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/privacy/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_privacy.tsx <account_privacy_cases.json>')

type Request = { id: string; number: number; kind: 'export' | 'delete'; status: string; createdAt: string }
type Case = {
  name: string
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Record<string, unknown>
  timeZone: string
  requests: Request[]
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
const req = (n: number, kind: Request['kind'], status: string, createdAt: string): Request => ({
  id: `r${n}`,
  number: n,
  kind,
  status,
  createdAt,
})

const cases: Case[] = [
  { name: 'none', me, branding, timeZone: 'Asia/Kolkata', requests: [] },
  {
    name: 'every-status-done',
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    requests: [
      req(4, 'export', 'completed', '2026-12-20T18:45:00.000Z'),
      req(3, 'export', 'rejected', '2026-11-02T05:00:00.000Z'),
      req(2, 'delete', 'rejected', '2026-09-04T19:00:00.000Z'),
      req(1, 'delete', 'completed', '2026-01-01T00:00:00.000Z'),
    ],
  },
  {
    name: 'copy-open-button-off',
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    requests: [req(5, 'export', 'open', '2026-12-30T10:00:00.000Z')],
    loyalty: { account: true },
  },
  {
    name: 'copy-in-progress',
    me,
    branding,
    timeZone: 'America/New_York',
    requests: [req(6, 'export', 'in_progress', '2026-03-08T06:30:00.000Z'), req(1, 'export', 'completed', '2025-03-08T06:30:00.000Z')],
  },
  {
    name: 'deletion-open-hides-delete',
    me: { id: 'c2', email: null, name: null, phone: '+919876543210' },
    branding: { ...branding, accent: '#0F766E', button: '#111827', corners: 'sharp', font: 'inter' },
    timeZone: 'Asia/Kolkata',
    requests: [req(7, 'delete', 'open', '2026-12-31T18:29:00.000Z')],
  },
  {
    name: 'deletion-in-progress',
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    requests: [req(8, 'delete', 'in_progress', '2026-12-31T18:31:00.000Z'), req(5, 'export', 'open', '2026-12-30T10:00:00.000Z')],
  },
]

const g = globalThis as { __acct?: unknown }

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
  g.__acct = { ...c, path: '/account/privacy' }
  const params = Promise.resolve({ storeId: 'store' })
  const page = await PrivacyPage({ params })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
