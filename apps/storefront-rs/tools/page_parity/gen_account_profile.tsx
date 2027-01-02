/**
 * Exact-HTML cases for the account's Profile page (`/account/profile`) on a Blocks theme (Rust
 * `render/account/profile.rs`): React's own `ProfilePage`
 * (`app/-s/[storeId]/account/(signed-in)/profile/page.tsx`) inside its `SignedInLayout`, async
 * components awaited in place, then `renderToString`.
 *
 * The phone picker is `React.lazy` (`@commerce/blocks/phone-input-lazy`): a warm server has it
 * loaded and draws the picker itself, not the Suspense fallback. So each case renders once to
 * start the load, waits for it, then renders again.
 *
 * Each case is the page's inputs for a store without passkeys or sign-in providers and a shopper
 * with no linked sign-in (otherwise the Security card shows and Rust hands the page back): the
 * shopper (`SignedInCustomer`: email, name, mobile, the three offers) and the checkout branding.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-profile.tsx <account_profile_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import ProfilePage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/profile/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_profile.tsx <account_profile_cases.json>')

type Me = {
  id: string
  email: string | null
  name: string | null
  phone: string | null
  acceptsMarketing: boolean
  acceptsWhatsapp: boolean
  acceptsSms: boolean
}
type Case = { name: string; me: Me; branding: Record<string, unknown>; loyalty?: { account: boolean } }

const branding = {
  logo: null,
  accent: '#6C3BAA',
  button: '#6C3BAA',
  font: 'plus-jakarta-sans',
  corners: 'soft',
  summary: { kind: 'solid', colour: '#FFFFFF', image: null },
  trustBadges: true,
}
const me: Me = {
  id: 'c1',
  email: 'asha@shop.in',
  name: 'Asha Rao',
  phone: '+919876543210',
  acceptsMarketing: false,
  acceptsWhatsapp: false,
  acceptsSms: false,
}

const cases: Case[] = [
  { name: 'full', me, branding },
  { name: 'all-offers-on', me: { ...me, acceptsMarketing: true, acceptsWhatsapp: true, acceptsSms: true }, branding },
  { name: 'email-only-offer', me: { ...me, acceptsMarketing: true }, branding, loyalty: { account: true } },
  { name: 'whatsapp-sms', me: { ...me, acceptsWhatsapp: true, acceptsSms: true }, branding },
  { name: 'no-name-no-phone', me: { ...me, name: null, phone: null }, branding },
  { name: 'empty-name-and-phone', me: { ...me, name: '', phone: '' }, branding },
  {
    name: 'phone-sign-in-dark-sharp',
    me: { ...me, email: null, name: 'Ravi <Kumar> & Sons', phone: '+916000000001' },
    branding: { ...branding, accent: '#0F766E', button: '#111827', corners: 'sharp', font: 'inter' },
  },
  { name: 'long-email', me: { ...me, email: 'a.very.long.address+tag@sub.example-store.co.in', phone: '+917012345678' }, branding },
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

async function draw(c: Case): Promise<string> {
  g.__acct = { ...c, path: '/account/profile' }
  const params = Promise.resolve({ storeId: 'store' })
  const page = await ProfilePage({ params })
  const layout = await SignedInLayout({ children: page, params })
  return renderToString(await resolve(layout))
}

// Warm the lazy phone picker (a first render starts its import).
const [first] = cases
if (first) await draw(first)
await new Promise((r) => setTimeout(r, 200))

const rows = []
for (const c of cases) {
  const html = await draw(c)
  if (html.includes('<!--$!-->') || html.includes('aria-busy="true"')) throw new Error(`${c.name}: the phone picker was not loaded`)
  rows.push({ ...c, html })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
