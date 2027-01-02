// Server actions the page's forms call: stubbed, nothing posts while rendering.
export default function Never(): never {
  throw new Error('drawn only on pages Rust hands back')
}
export const balanceView = () => null
export const storePreorderPolicy = async () => null
export const MARKET_HEADERS = { locale: 'x-market-locale' }
export const reorderAction = async () => {}
export const signOutAction = async () => {}
// The address book's server actions: the generators draw the page, nothing posts.
export const saveAddressAction = async () => ({ ok: true })
export const deleteAddressAction = async () => {}
export const defaultAddressAction = async () => {}
// The review sheet's server action: the sheet stays closed, nothing posts.
export const leaveReviewAction = async () => ({ ok: false, error: 'generic' })
// "Pay balance" (`BalanceDue`'s form): drawn, nothing posts.
export const payBalanceAction = async () => {}
// Cancel / Change address server actions: their forms stay closed, nothing posts.
export const shopperCancelAction = async () => ({ ok: false, error: '' })
export const shopperAddressAction = async () => ({ ok: false, errors: {} })
