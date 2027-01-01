/** Settings → Checkout → the phone code that fills in a returning shopper's address. */
export const checkoutPhoneCodeContent = {
  label: 'Fill in the address with a phone code',
  hint: 'Shoppers start with their mobile number and get a code. The right code fills in the address from their last order in your shop. Anyone can continue without a code, and it does not sign them in.',
  cost: 'Each code is one paid message: WhatsApp or your SMS company charges you for it.',
  cannotSend: {
    notConnected:
      'Your store cannot send codes yet, so checkout stays as it is. Connect WhatsApp, or add an SMS app.',
    noTemplate:
      'WhatsApp is connected, but Meta has not approved the sign-in code message yet, so checkout stays as it is. Add it in WhatsApp Manager as an Authentication template named login_code, in the same language as your other templates.',
  },
  accountRequired:
    'Your store asks shoppers to sign in before they order, so this code is not used. Let guests check out to use it.',
  unknown: 'Could not check whether your store can send codes. Reload the page to try again.',
  openWhatsapp: 'Open WhatsApp',
  openAccounts: 'Open Customer accounts',
}
