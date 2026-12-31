// `@commerce/core` for the account parity generator: the case's data (`globalThis.__acct`).
type Acct = {
  me: { id: string }
  branding: unknown
  creditPaise: number
  reviewsOn: boolean
  orders: unknown[]
  loyalty?: { account: boolean; accountStatus: boolean }
}
const acct = () => (globalThis as unknown as { __acct: Acct }).__acct
export const installedApps = async () => (acct().reviewsOn ? ['reviews'] : [])
export const listCustomerOrders = async () => acct().orders
// The Loyalty points app: installed when the case has `loyalty`, with its two account switches.
export const loyaltyState = async () => {
  const l = acct().loyalty
  return l
    ? {
        installed: true,
        settings: { pages: { account: l.account, accountStatus: l.accountStatus } },
      }
    : { installed: false, settings: { pages: {} } }
}
export const spendableStoreCredit = async () => acct().creditPaise
export const storeCheckoutLook = async () => ({ branding: acct().branding })
