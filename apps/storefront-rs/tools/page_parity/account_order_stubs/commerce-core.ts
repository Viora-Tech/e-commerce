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
