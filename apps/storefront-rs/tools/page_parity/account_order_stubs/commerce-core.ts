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
export const loyaltyState = async () => {
  const l = acct().loyalty
  return l
    ? { installed: true, settings: { pages: { account: l.account, accountStatus: false } } }
    : { installed: false, settings: { pages: {} } }
}
export const storeCheckoutLook = async () => ({ branding: acct().branding })
