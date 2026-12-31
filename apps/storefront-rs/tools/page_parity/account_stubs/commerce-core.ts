// `@commerce/core` for the account parity generator: the case's data (`globalThis.__acct`).
type Acct = {
  me: { id: string }
  branding: unknown
  creditPaise: number
  reviewsOn: boolean
  orders: unknown[]
}
const acct = () => (globalThis as unknown as { __acct: Acct }).__acct
export const installedApps = async () => (acct().reviewsOn ? ['reviews'] : [])
export const listCustomerOrders = async () => acct().orders
export const loyaltyState = async () => ({ installed: false, settings: { pages: {} } })
export const spendableStoreCredit = async () => acct().creditPaise
export const storeCheckoutLook = async () => ({ branding: acct().branding })
