/**
 * Exact-HTML cases for the account's Addresses page (`/account/addresses`) on a Blocks
 * theme (Rust `render/account/addresses.rs`): React's own `AddressesPage`
 * (`app/-s/[storeId]/account/(signed-in)/addresses/page.tsx`: the client `AddressBook`) inside its `SignedInLayout`,
 * async components awaited in place, then `renderToString`.
 *
 * Each case is the page's inputs: the signed-in shopper, the checkout branding and
 * `listAddresses`'s answer (default first, then newest), plus `editing`: the form a click on Add
 * or Edit leaves open (Rust draws it for `?edit=new` / `?edit=<id>`, the page script's link).
 * Rust reads the same from the database.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-addresses.tsx <account_addresses_cases.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import AddressesPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/addresses/page'

// A second file: real cases (read from a throwaway copy) drawn instead of the built-in ones.
const [out, given] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_addresses.tsx <account_addresses_cases.json>')

type Address = {
  id: string
  name: string
  line1: string
  line2: string | null
  city: string
  stateCode: string
  pincode: string
  phone: string
  label: null
  isDefault: boolean
  isDefaultBilling: boolean
  businessName: null
  gstin: null
}
type Case = {
  name: string
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Record<string, unknown>
  timeZone: string
  addresses: Address[]
  editing?: string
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

function address(id: string, over: Partial<Address> = {}): Address {
  return {
    id,
    name: 'Asha Rao',
    line1: '14, MG Road',
    line2: null,
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560001',
    phone: '9876543210',
    label: null,
    isDefault: false,
    isDefaultBilling: false,
    businessName: null,
    gstin: null,
    ...over,
  }
}

const home = address('01a2a000-0000-7000-8000-000000000001', { isDefault: true })
const office = address('01a2a000-0000-7000-8000-000000000002', {
  name: 'Asha & Co <Office>',
  line1: 'Tower B, "Cyber" Park',
  line2: 'Floor 9, Desk 12',
  city: 'Gurugram',
  stateCode: 'HR',
  pincode: '122002',
  phone: '9811122233',
})
const odd = address('01a2a000-0000-7000-8000-000000000003', {
  name: 'Ravi',
  line1: 'Near old bus stand',
  line2: '',
  city: 'Leh',
  stateCode: 'XX',
  pincode: '194101',
  phone: '7000000001',
})
const many = [home, office, odd]

const cases: Case[] = [
  { name: 'empty', me, branding, timeZone: 'Asia/Kolkata', addresses: [] },
  { name: 'empty-adding', me, branding, timeZone: 'Asia/Kolkata', addresses: [], editing: 'new' },
  { name: 'one-default', me, branding, timeZone: 'Asia/Kolkata', addresses: [home] },
  { name: 'several', me, branding, timeZone: 'Asia/Kolkata', addresses: many },
  { name: 'several-adding', me, branding, timeZone: 'Asia/Kolkata', addresses: many, editing: 'new' },
  { name: 'edit-default', me, branding, timeZone: 'Asia/Kolkata', addresses: many, editing: home.id },
  { name: 'edit-other', me, branding, timeZone: 'Asia/Kolkata', addresses: many, editing: office.id },
  { name: 'edit-unknown-state', me, branding, timeZone: 'Asia/Kolkata', addresses: many, editing: odd.id },
  {
    name: 'no-default-phone-only-loyalty',
    me: { id: 'c2', email: null, name: null, phone: '+919876543210' },
    branding: { ...branding, accent: '#0F766E', button: '#111827', corners: 'sharp', font: 'inter' },
    timeZone: 'Asia/Kolkata',
    addresses: [office, odd],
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
for (const c of given ? (JSON.parse(readFileSync(given, 'utf8')) as Case[]) : cases) {
  g.__acct = { ...c, path: '/account/addresses' } as Case
  const params = Promise.resolve({ storeId: 'store' })
  const page = await AddressesPage({ params })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
