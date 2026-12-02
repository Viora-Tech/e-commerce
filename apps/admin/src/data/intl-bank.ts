/**
 * Copy for Settings → Payments → Manual payment methods → "Bank transfer abroad" (Markets): the
 * store's own accounts in other currencies, one per currency, shown to shoppers on a market in
 * that currency.
 */
export const intlBankContent = {
  heading: 'Bank transfer abroad',
  help: 'Shoppers on a market in another currency (USD, GBP, EUR…) send money to your account in that currency, for example a Razorpay global account. The order waits as "Payment pending" until you mark it paid.',
  on: 'Show to shoppers abroad',
  active: 'Active',
  off: 'Off',
  empty: 'No accounts yet. Add one for each currency you take.',
  add: 'Add account',
  edit: 'Edit',
  remove: 'Remove',
  removeLabel: (currency: string) => `Remove the ${currency} account`,
  editLabel: (currency: string) => `Edit the ${currency} account`,
  accountLine: (bank: string, last: string) => `${bank} · ending ${last}`,
  saved: 'Saved.',
  saveFailed: 'Could not save. Try again.',
  dialog: {
    addTitle: 'Add a bank account abroad',
    editTitle: (currency: string) => `${currency} account`,
    description:
      'Shoppers paying in this currency see these details at checkout, on the thank-you page and in the order email. Copy them exactly from your bank or Razorpay dashboard.',
    currency: 'Currency',
    currencyHelp: 'Shoppers on a market in this currency are offered this account.',
    bankName: 'Bank',
    accountHolder: 'Account holder',
    accountNumber: 'Account number or IBAN',
    routingCode: 'Routing code',
    routingCodeHelp:
      'ABA routing number (US), sort code (UK), BSB (Australia) or transit number (Canada). Leave empty for an IBAN.',
    swift: 'SWIFT / BIC',
    instructions: 'Instructions for the shopper',
    instructionsPlaceholder:
      'Quote your order number as the reference. Transfers take 1 to 3 working days.',
    taken: 'You already have an account in this currency.',
    cancel: 'Cancel',
    save: 'Save',
  },
}
