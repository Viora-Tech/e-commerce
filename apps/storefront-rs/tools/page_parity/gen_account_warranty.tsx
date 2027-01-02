/**
 * Exact-HTML cases for the account's warranty claim form (`/account/orders/<n>/warranty`) on a
 * Blocks theme (Rust `render/account/forms.rs`, `warranty_html`): React's own
 * `AccountWarrantyPage` (`app/-s/[storeId]/account/(signed-in)/orders/[number]/warranty/page.tsx`,
 * `WarrantyForm` with `ClaimSection`, `ClaimFiles` and `SendBackFields`) inside its
 * `SignedInLayout`, async components awaited in place, then `renderToString`.
 *
 * Each case is what the page reads: the signed-in shopper, the checkout branding, the store's
 * time zone, `getCustomerOrder` (number, address), `warrantyState` (where cover counts from, each
 * line's cover end, `claimable` and `askSerial`), the store's proof rules (`loadReturnPolicy`),
 * `shopperClaimsClosed` (not closed here: a closed shopper is handed back) and `listAddresses`.
 * Rust reads the same and must write the same bytes. The server actions are stubs.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-warranty.tsx <account_warranty_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import AccountWarrantyPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/orders/[number]/warranty/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_warranty.tsx <account_warranty_cases.json>')

type Json = Record<string, unknown>
type Line = {
  id: string
  title: string
  variantTitle: string | null
  imageUrl: string | null
  endsAt: string | null
  covered: boolean
  claimable: number
  askSerial: boolean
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
  order: { number: number; address: Omit<Address, 'id'> | null }
  warranty: { open: boolean; startFrom: 'delivered' | 'ordered'; lines: Line[] }
  proof: { photos: boolean; video: boolean; invoice: boolean }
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
  line2: 'Flat 4',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560001',
  phone: '+919876543210',
}
const saved: Address[] = [
  { id: 'a1', ...address, line2: null },
  { id: 'a2', name: 'Office <HQ>', line1: '4th floor, Tower B', line2: null, city: 'Gurugram', stateCode: 'HR', pincode: '122002', phone: '+919811111111' },
]
const line = (id: string, over: Partial<Line> = {}): Line => ({
  id,
  title: 'Claw Aquila',
  variantTitle: 'Black',
  imageUrl: 'https://cdn.shop.in/p/1.jpg?w=400&h=400',
  endsAt: '2027-12-19T18:29:59.999Z',
  covered: true,
  claimable: 1,
  askSerial: true,
  ...over,
})

function kase(name: string, over: Partial<Omit<Case, 'order'>> & { order?: Partial<Case['order']> } = {}): Case {
  const number = over.order?.number ?? 2441
  return {
    name,
    path: `/account/orders/${number}/warranty`,
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    addresses: [],
    proof: { photos: true, video: true, invoice: false },
    warranty: { open: true, startFrom: 'delivered', lines: [line('l1')] },
    ...over,
    order: { number, address, ...over.order },
  }
}

const cases: Case[] = [
  // One covered line (picked already), a serial number asked, the order's address.
  kase('one-line-serial'),
  // Four lines: one not covered and one already claimed drop out; two to choose from (nothing
  // picked, so no serial card); cover counts from the order day; no address on the order.
  {
    ...kase('choose-from-order-day', {
      order: { number: 7, address: null },
      addresses: saved,
      proof: { photos: true, video: false, invoice: false },
      warranty: {
        open: true,
        startFrom: 'ordered',
        lines: [
          line('l1', { title: 'Wooting <60HE> & "more"', variantTitle: 'Default', imageUrl: null }),
          line('l2', { covered: false, endsAt: '2026-01-01T00:00:00.000Z' }),
          line('l3', { claimable: 0 }),
          line('l4', { title: 'Glass pad', variantTitle: null, askSerial: false, endsAt: '2028-06-30T10:00:00.000Z', claimable: 2 }),
        ],
      },
    }),
    loyalty: { account: true },
  },
  // One line without a serial, no picture, no proof asked.
  kase('no-serial-no-proof', {
    proof: { photos: false, video: false, invoice: false },
    warranty: { open: true, startFrom: 'delivered', lines: [line('l9', { askSerial: false, imageUrl: null, variantTitle: null })] },
  }),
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
  const page = await AccountWarrantyPage({ params })
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
