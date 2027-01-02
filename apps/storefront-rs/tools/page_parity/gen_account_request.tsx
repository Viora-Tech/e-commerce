/**
 * Exact-HTML cases for the account's request page (`/account/orders/<n>/requests/<r>`: one
 * exchange or warranty claim) on a Blocks theme (Rust `render/account/request.rs`): React's own
 * `AccountRequestPage` (`app/-s/[storeId]/account/(signed-in)/orders/[number]/requests/[request]/page.tsx`,
 * `AftercareHead`, `OfferAnswer`, `RequestSteps`, `RequestItemCard`, `ClaimMessages`) inside its
 * `SignedInLayout`, async components awaited in place, then `renderToString`.
 *
 * Each case is what the page reads, as stored: the signed-in shopper, the checkout branding, the
 * store's time zone, name and contact email (`readStoreProfile`), the order (number, the item
 * line's picture), the request row (`return_request`, with its first line, live new order, the
 * claimed line's cover end and the offered size's title: what `shopperRequests` reads), the
 * claim's messages (`claim_message`) and the query (`sent`). The stubbed `shopperRequests` and
 * `claimThread` build their views as core does, with the real `aftercareTimeline`, `feeDue` and
 * `claimStatusLines`; Rust builds the same from the same rows and must write the same bytes.
 * `now` pins the clock the chat's "Today" and "Yesterday" read. The server actions are stubs.
 *
 *   apps/storefront-rs/tools/page_parity/account_order_stubs/setup.sh <dir>
 *   cd <dir> && bun --no-env-file gen-account-request.tsx <account_request_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import SignedInLayout from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/layout'
import AccountRequestPage from '../../../storefront/src/app/-s/[storeId]/account/(signed-in)/orders/[number]/requests/[request]/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_account_request.tsx <account_request_cases.json>')

type Json = Record<string, unknown>
type Message = { id: string; author: 'shop' | 'customer'; body: string; at: string; readByCustomerAt: string | null }
type Row = {
  id: string
  number: number
  kind: 'exchange' | 'warranty'
  status: string
  resolution: string | null
  requestedAt: string
  approvedAt: string | null
  rejectedAt: string | null
  pickupArrangedAt: string | null
  receivedAt: string | null
  testedAt: string | null
  resolvedAt: string | null
  sentBackAt: string | null
  offer: Json | null
  decisionNote: string | null
  reason: string | null
  serialNumber: string | null
  testResult: string | null
  heldStock: unknown
  heldUntil: string | null
  feePaise: number | null
  feePaidAt: string | null
  refundAmountPaise: number | null
  pickupMethod: string | null
  pickupWaybill: string | null
  sentBackCourier: string | null
  sentBackWaybill: string | null
}
type Case = {
  name: string
  path: string
  now: string
  me: { id: string; email: string | null; name: string | null; phone: string | null }
  branding: Json
  timeZone: string
  loyalty?: { account: boolean }
  store: { name: string; contactEmail: string }
  query: Record<string, string | string[]>
  order: { number: number; lines: { id: string; imageUrl: string | null }[] }
  request: Row
  line: { orderLineId: string; title: string; from: string | null; wanted: string | null; quantity: number } | null
  newOrder: { number: number; sentAt: string | null } | null
  coverEndsAt: string | null
  offered: string | null
  messages: Message[]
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
const row = (over: Partial<Row> = {}): Row => ({
  id: 'r1',
  number: 1007,
  kind: 'exchange',
  status: 'requested',
  resolution: null,
  requestedAt: '2026-12-20T09:15:00.000Z',
  approvedAt: null,
  rejectedAt: null,
  pickupArrangedAt: null,
  receivedAt: null,
  testedAt: null,
  resolvedAt: null,
  sentBackAt: null,
  offer: null,
  decisionNote: null,
  reason: null,
  serialNumber: null,
  testResult: null,
  heldStock: null,
  heldUntil: null,
  feePaise: null,
  feePaidAt: null,
  refundAmountPaise: null,
  pickupMethod: null,
  pickupWaybill: null,
  sentBackCourier: null,
  sentBackWaybill: null,
  ...over,
})
const swap = { orderLineId: 'l1', title: 'Claw Aquila', from: 'M / Black', wanted: 'L / Black', quantity: 1 }
const claim = { orderLineId: 'l1', title: 'Wooting <60HE> & "more"', from: 'Default', wanted: null, quantity: 1 }

function kase(name: string, over: Partial<Case> = {}): Case {
  const number = over.order?.number ?? 2441
  const request = over.request ?? row()
  return {
    name,
    path: `/account/orders/${number}/requests/${request.number}`,
    now: '2027-01-02T10:00:00.000Z',
    me,
    branding,
    timeZone: 'Asia/Kolkata',
    store: { name: 'Waimers', contactEmail: 'help@shop.in' },
    query: {},
    order: { number, lines: [{ id: 'l0', imageUrl: null }, { id: 'l1', imageUrl: 'https://cdn.shop.in/p/1.jpg?w=400&h=400' }] },
    line: swap,
    newOrder: null,
    coverEndsAt: null,
    offered: null,
    messages: [],
    ...over,
    request,
  }
}

const cases: Case[] = [
  // Just sent (`?sent=1`): the green line, the steps all ahead, the swap with its price.
  kase('exchange-sent', { query: { sent: '1' } }),
  // The wanted size sold out: wait for stock, expected on a day; no contact email; Points nav.
  {
    ...kase('offer-wait', {
      store: { name: 'Waimers', contactEmail: '' },
      request: row({ offer: { choice: 'wait', variantId: null, expectedOn: '2027-01-20', sentAt: '2026-12-21T10:00:00.000Z', answer: null, answeredAt: null } }),
    }),
    loyalty: { account: true },
  },
  // Another size offered (its title), no picture, a second `sent` (an array: still shown).
  kase('offer-variant', {
    query: { sent: ['1', '1'] },
    order: { number: 7, lines: [] },
    offered: 'XL / Black',
    request: row({ offer: { choice: 'variant', variantId: 'v9', expectedOn: null, sentAt: '2026-12-21T10:00:00.000Z', answer: null, answeredAt: null } }),
  }),
  // Approved, the courier on its way with the new size held until a day.
  kase('in-transit-held', {
    request: row({
      status: 'in_transit',
      approvedAt: '2026-12-21T04:00:00.000Z',
      pickupArrangedAt: '2026-12-22T06:30:00.000Z',
      pickupMethod: 'courier',
      pickupWaybill: 'DL123456',
      heldStock: [{ variantId: 'v2', locationId: 'x', quantity: 1 }],
      heldUntil: '2027-01-05T18:29:59.000Z',
      offer: { choice: 'variant', variantId: 'v2', expectedOn: null, sentAt: '2026-12-21T01:00:00.000Z', answer: 'yes', answeredAt: '2026-12-21T02:00:00.000Z' },
    }),
  }),
  // Finished with the new item sent: "Track your new item", the offer step done.
  kase('exchange-done-new-order', {
    newOrder: { number: 2502, sentAt: '2026-12-28T11:00:00.000Z' },
    request: row({
      status: 'resolved',
      resolution: 'exchange',
      approvedAt: '2026-12-21T04:00:00.000Z',
      receivedAt: '2026-12-24T08:00:00.000Z',
      resolvedAt: '2026-12-28T11:05:00.000Z',
      pickupMethod: 'customer',
      feePaise: 9900,
      feePaidAt: '2026-12-21T05:00:00.000Z',
    }),
  }),
  // Cancelled.
  kase('exchange-cancelled', {
    request: row({ status: 'cancelled', resolvedAt: '2026-12-22T12:00:00.000Z' }),
  }),
  // A claim approved, sent by the shopper; the chat over several days, one unread from the shop.
  kase('claim-approved-messages', {
    line: claim,
    coverEndsAt: '2027-12-19T18:29:59.999Z',
    store: { name: 'waimers', contactEmail: 'help@shop.in' },
    request: row({
      kind: 'warranty',
      number: 1012,
      status: 'approved',
      reason: 'problem:clicks',
      serialNumber: 'SN-00091 <A>',
      approvedAt: '2027-01-01T05:10:00.000Z',
      pickupMethod: 'customer',
    }),
    messages: [
      { id: 'm1', author: 'customer', body: 'It double clicks.\nSince last week & more', at: '2025-12-20T09:20:00.000Z', readByCustomerAt: '2025-12-20T09:20:00.000Z' },
      { id: 'm2', author: 'shop', body: 'Please send a video.', at: '2026-12-22T06:00:00.000Z', readByCustomerAt: '2026-12-22T08:00:00.000Z' },
      { id: 'm3', author: 'customer', body: 'Sent <here>', at: '2027-01-01T04:00:00.000Z', readByCustomerAt: '2027-01-01T04:00:00.000Z' },
      { id: 'm4', author: 'shop', body: 'Thanks, approved.', at: '2027-01-02T00:05:00.000Z', readByCustomerAt: null },
    ],
  }),
  // A claim declined after the test: the reason, sent back, "Think this is wrong?", no chat yet.
  kase('claim-rejected', {
    line: { ...claim, from: 'White' },
    request: row({
      kind: 'warranty',
      number: 1013,
      status: 'rejected',
      decisionNote: 'Water damage is not covered.',
      testResult: 'not_covered',
      approvedAt: '2026-12-21T04:00:00.000Z',
      pickupArrangedAt: '2026-12-22T06:30:00.000Z',
      receivedAt: '2026-12-24T08:00:00.000Z',
      testedAt: '2026-12-25T08:00:00.000Z',
      rejectedAt: '2026-12-25T09:00:00.000Z',
      sentBackAt: '2026-12-27T09:00:00.000Z',
      sentBackCourier: 'Delhivery',
      sentBackWaybill: 'DV998',
      pickupWaybill: 'PK1',
      pickupMethod: 'courier',
    }),
  }),
  // A paid repair sent back: "Your repaired item is on its way back to you", the fee row, UTC.
  kase('claim-repaired', {
    timeZone: 'UTC',
    line: claim,
    coverEndsAt: '2027-06-30T10:00:00.000Z',
    request: row({
      kind: 'warranty',
      number: 1014,
      status: 'received',
      resolution: 'repair',
      reason: 'custom:Fell off the desk',
      testResult: 'fault',
      approvedAt: '2026-12-21T04:00:00.000Z',
      receivedAt: '2026-12-24T20:00:00.000Z',
      testedAt: '2026-12-25T08:00:00.000Z',
      sentBackAt: '2026-12-30T23:30:00.000Z',
      sentBackWaybill: 'BD77',
      feePaise: 49900,
      feePaidAt: '2026-12-26T00:00:00.000Z',
      pickupMethod: 'customer',
    }),
    messages: [{ id: 'm1', author: 'shop', body: 'Repair done.', at: '2026-12-30T23:40:00.000Z', readByCustomerAt: '2026-12-31T01:00:00.000Z' }],
  }),
  // The repair price still owed.
  kase('claim-fee-due', {
    line: claim,
    request: row({ kind: 'warranty', number: 1015, status: 'received', resolution: 'repair', testResult: 'fault', approvedAt: '2026-12-21T04:00:00.000Z', receivedAt: '2026-12-24T08:00:00.000Z', testedAt: '2026-12-25T08:00:00.000Z', feePaise: 120000, pickupMethod: 'courier' }),
  }),
  // Refunded as store credit, finished.
  kase('claim-credited', {
    line: claim,
    request: row({ kind: 'warranty', number: 1016, status: 'resolved', resolution: 'store_credit', refundAmountPaise: 259900, approvedAt: '2026-12-21T04:00:00.000Z', receivedAt: '2026-12-24T08:00:00.000Z', testedAt: '2026-12-25T08:00:00.000Z', resolvedAt: '2026-12-26T08:00:00.000Z', pickupMethod: 'courier', pickupArrangedAt: '2026-12-22T06:30:00.000Z' }),
  }),
  // Just sent, still waiting: a claim with nothing decided, no chat.
  kase('claim-requested', {
    line: { ...claim, from: null },
    query: { sent: '' },
    request: row({ kind: 'warranty', number: 1017, reason: 'problem:not_on' }),
  }),
]

const g = globalThis as { __acct?: Case }

/** The tree with every async component awaited in its place (`AccountFrame`, `ClaimMessages`). */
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
  const params = Promise.resolve({ storeId: 'store', number: String(c.order.number), request: String(c.request.number) })
  const page = await AccountRequestPage({ params, searchParams: Promise.resolve(c.query) } as never)
  const layout = await SignedInLayout({ children: page, params })
  rows.push({ ...c, html: renderToString(await resolve(layout)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
