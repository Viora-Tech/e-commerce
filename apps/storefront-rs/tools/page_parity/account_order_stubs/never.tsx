// Parts Rust hands back (balance due, reviews, requests, self-service forms): never drawn here.
export default function Never(): never {
  throw new Error('drawn only on pages Rust hands back')
}
export const orderReviews = async () => null
export const balanceView = () => null
export const storePreorderPolicy = async () => null
export const MARKET_HEADERS = { locale: 'x-market-locale' }
export const returnTimeline = (): never => {
  throw new Error('returns list: handed back')
}
export const reorderAction = async () => {}
export const signOutAction = async () => {}
// The address book's server actions: the generators draw the page, nothing posts.
export const saveAddressAction = async () => ({ ok: true })
export const deleteAddressAction = async () => {}
export const defaultAddressAction = async () => {}
