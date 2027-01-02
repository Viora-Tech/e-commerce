// `@commerce/core` for the order page parity generator: the case's data (`globalThis.__acct`).
type Acct = {
  me: { id: string }
  branding: unknown
  order: Record<string, unknown>
  returns: { eligibility: Record<string, unknown>; returns: unknown[] } & Record<string, unknown>
  selfService: unknown
  loyalty?: { account: boolean }
}
const acct = () => (globalThis as unknown as { __acct: Acct }).__acct
const date = (v: unknown) => (typeof v === 'string' ? new Date(v) : v)
export const getCustomerOrder = async () => {
  const o = acct().order
  return { ...o, placedAt: date(o.placedAt) }
}
export const installedApps = async () => []
export const orderReturnState = async () => {
  const r = acct().returns
  return { ...r, eligibility: { ...r.eligibility, closesAt: date(r.eligibility.closesAt) } }
}
export const orderViewToken = () => 'token'
export const shopperOrderActions = async () => acct().selfService
export const storefrontOriginFor = async () => 'https://shop.in'
// The Points page reads the app's numbers too (`settings`: pointsPer100, birthdayPoints...).
export const loyaltyState = async () => {
  const l = acct().loyalty as { account: boolean; settings?: Record<string, unknown> } | undefined
  return l
    ? {
        installed: true,
        settings: { ...(l.settings ?? {}), pages: { account: l.account, accountStatus: false } },
      }
    : { installed: false, settings: { pages: {} } }
}
export const storeCheckoutLook = async () => ({ branding: acct().branding })
// The Store credit page: the case's balance and its lines (`shopperStoreCredit`), cut to the
// page's `limit` as the query is.
export const shopperStoreCredit = async (_ctx: unknown, _id: string, limit: number) => {
  const c = (globalThis as unknown as { __acct: { credit: { balancePaise: number; entries: Record<string, unknown>[] } } }).__acct.credit
  return {
    balancePaise: c.balancePaise,
    entries: c.entries.slice(0, limit).map((e) => ({ ...e, createdAt: date(e.createdAt) })),
  }
}
// The address book (`listAddresses`): the case's addresses, as the query orders them.
export const listAddresses = async () =>
  (globalThis as unknown as { __acct: { addresses: unknown[] } }).__acct.addresses
// The Points page (`shopperPoints`): the case's summary, birthday and lines, cut to the page's
// `limit` as the query is.
export const shopperPoints = async (_ctx: unknown, _id: string, limit: number) => {
  const p = (globalThis as unknown as { __acct: { points: { entries: Record<string, unknown>[] } & Record<string, unknown> } }).__acct.points
  return {
    ...p,
    entries: p.entries.slice(0, limit).map((e) => ({ ...e, createdAt: date(e.createdAt), availableAt: date(e.availableAt) })),
  }
}
// The "Your data" page (`customerDataRequests`): the case's requests, newest first.
export const customerDataRequests = async () =>
  (globalThis as unknown as { __acct: { requests: Record<string, unknown>[] } }).__acct.requests.map((r) => ({
    ...r,
    createdAt: date(r.createdAt),
  }))
// The return form's reason codes: the real `customReasonCode`.
export { customReasonCode } from '../core/reasons'
// The exchange form: the case's `exchangeState` and `exchangesUsed`.
export const exchangeState = async () => {
  const x = (globalThis as unknown as { __acct: { exchange: { closesAt: string | null } } }).__acct.exchange
  return { ...x, closesAt: date(x.closesAt) }
}
export const exchangesUsed = async () => (globalThis as unknown as { __acct: { used: number } }).__acct.used
// The warranty claim form: the case's `warrantyState`, its proof rules (`loadReturnPolicy`) and
// an open shopper (`shopperClaimsClosed`: a closed one is handed back, not drawn).
export const warrantyState = async () => {
  const w = (globalThis as unknown as { __acct: { warranty: { lines: { endsAt: string | null }[] } } }).__acct.warranty
  return { ...w, lines: w.lines.map((l) => ({ ...l, endsAt: date(l.endsAt) })) }
}
export const loadReturnPolicy = async () => ({
  warranty: { proof: (globalThis as unknown as { __acct: { proof: unknown } }).__acct.proof },
})
export const shopperClaimsClosed = async () => null
// The request page (`shopperRequests`, `readStoreProfile`, `claimThread`): the case's stored rows,
// turned into the views as core does (`returns/shopper-aftercare.ts`, `returns/claim-messages.ts`)
// with the real `aftercareTimeline`, `feeDue` and `claimStatusLines` (copied in by setup.sh).
import { aftercareTimeline, feeDue } from './aftercare-timeline'
import { claimStatusLines } from './claim-rules'
type Req = {
  request: Record<string, unknown> & { offer: Record<string, unknown> | null; heldStock: unknown[] | null }
  line: Record<string, unknown> | null
  newOrder: { number: number; sentAt: string | null } | null
  coverEndsAt: string | null
  offered: string | null
  store: { name: string; contactEmail: string }
  messages: { id: string; author: 'shop' | 'customer'; body: string; at: string; readByCustomerAt: string | null }[]
}
const req = () => (globalThis as unknown as { __acct: Req }).__acct
const at = (v: unknown) => (typeof v === 'string' ? new Date(v) : (v as Date | null))
const times = (r: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...r }
  for (const k of ['requestedAt', 'approvedAt', 'rejectedAt', 'pickupArrangedAt', 'receivedAt', 'testedAt', 'resolvedAt', 'sentBackAt', 'heldUntil', 'feePaidAt']) out[k] = at(r[k])
  return out as Record<string, never>
}
export const shopperRequests = async () => {
  const c = req()
  const r = times(c.request) as Record<string, any>
  const kind = r.kind === 'warranty' ? 'warranty' : 'exchange'
  const newOrder = c.newOrder && { number: c.newOrder.number, sentAt: at(c.newOrder.sentAt) }
  const line = c.line
  const { offer } = r
  return [
    {
      id: r.id,
      number: r.number,
      label: `R-${r.number}`,
      kind,
      status: r.status,
      resolution: r.resolution,
      requestedAt: r.requestedAt,
      steps: aftercareTimeline({
        ...r,
        kind,
        offer: offer && { answer: offer.answer, answeredAt: offer.answeredAt ? new Date(offer.answeredAt) : null },
        newItemSentAt: newOrder?.sentAt ?? null,
      }),
      item: line && { orderLineId: line.orderLineId, title: line.title, from: line.from, wanted: line.wanted, quantity: line.quantity },
      offer: offer && r.status === 'requested' && !offer.answer ? { choice: offer.choice, variant: c.offered ?? null, expectedOn: offer.expectedOn } : null,
      declined: r.status === 'rejected' ? r.decisionNote : null,
      reason: r.reason,
      serialNumber: r.serialNumber,
      testResult: r.testResult,
      warrantyUntil: kind === 'warranty' ? at(c.coverEndsAt) : null,
      heldUntil: r.heldStock?.length ? r.heldUntil : null,
      feePaise: r.feePaise ?? 0,
      feeDue: feeDue(r) && r.status !== 'cancelled' && r.status !== 'rejected',
      refundAmountPaise: r.refundAmountPaise,
      pickup: { method: r.pickupMethod, waybill: r.pickupWaybill },
      sentBack: r.sentBackAt ? { courier: r.sentBackCourier, waybill: r.sentBackWaybill } : null,
      newOrder: newOrder && { number: newOrder.number, sentAt: newOrder.sentAt },
    },
  ]
}
export const readStoreProfile = async () => ({ name: req().store.name, contactEmail: req().store.contactEmail })
export const claimThread = async () => {
  const c = req()
  const messages = c.messages.map((m) => ({
    kind: 'message' as const,
    id: m.id,
    author: m.author,
    body: m.body,
    at: new Date(m.at),
    unread: m.author === 'shop' && m.readByCustomerAt === null,
  }))
  const statuses = claimStatusLines(times(c.request) as never).map((s: object) => ({ kind: 'status' as const, ...s }))
  const entries = [...messages, ...statuses].sort((a, b) => (a as { at: Date }).at.getTime() - (b as { at: Date }).at.getTime())
  return { entries, unread: messages.filter((m) => m.unread).length }
}
export const markClaimRead = async () => {}
