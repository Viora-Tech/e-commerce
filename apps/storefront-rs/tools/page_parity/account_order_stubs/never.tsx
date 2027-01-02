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
// The Points page's birthday card: drawn, nothing posts.
export const saveBirthdayAction = async () => ({ ok: false, reason: 'failed' })
// The Profile page's form and the Security card (drawn only on pages Rust hands back): nothing posts.
export const saveProfileAction = async () => ({ ok: true })
export const passkeyRegisterAction = async () => ({ ok: false })
export const passkeyRegisterOptionsAction = async () => ({ ok: false })
export const removeIdentityAction = async () => ({ ok: false })
export const removePasskeyAction = async () => ({ ok: false })
export const startRegistration = async () => ({})
// The "Your data" page's buttons: drawn, nothing posts.
export const requestDataCopyAction = async () => ({ ok: false })
export const requestDeletionCodeAction = async () => ({ ok: false })
export const confirmDeletionAction = async () => undefined
// The return request form's server actions (`lib/return-actions`): drawn, nothing uploads or posts.
export const uploadReturnPhotoAction = async () => ({ ok: false, error: '' })
export const submitReturnAction = async () => undefined
// The exchange and warranty forms' server actions (`lib/aftercare-actions`): nothing posts.
export const submitExchangeAction = async () => ({ error: '' })
export const submitWarrantyAction = async () => ({ error: '' })
export const startClaimVideoAction = async () => ({ ok: false, error: '' })
// `lib/returns-view` (server only): the claims-closed page's contact, never drawn here.
export const returnsContact = async () => ({ whatsapp: null, email: null })
// The request page's offer answer and claim reply (`lib/aftercare-actions`, `lib/claim-message-actions`): nothing posts.
export const answerOfferAction = async () => undefined
export const sendClaimMessageAction = async () => ({ ok: true })
