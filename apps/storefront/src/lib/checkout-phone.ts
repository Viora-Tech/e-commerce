/** SOURCE OF TRUTH: whether the checkout asks for a phone code — WHAT: the store's switch (Settings → Checkout), that guests may buy, and that a code can really be sent now / WHY: the page and the actions must agree, and everything short of a yes keeps the ordinary checkout */
import 'server-only'

import { settingsSecret } from '@commerce/config'
import {
  CHECKOUT_CODE_RESEND_MS,
  checkoutCodeMethods,
  checkoutCodeReadiness,
  loadCustomerAccountSettings,
  storeCheckoutSettings,
  verifiedCheckoutPhone,
} from '@commerce/core'
import type { CheckoutPhoneSetup, PhoneCodeMethod } from './checkout-phone-result'
import { devOtpEnabled } from './dev-otp'
import { codeChannelDeps } from './sign-in-methods'
import { inStore } from './store-context'

/**
 * The ways this store can send a checkout code; empty when the step is off. In development with
 * `DEV_LOGIN_OTP=1` both ways count and nothing is sent: the code is read at `/api/dev/otp`.
 */
export async function checkoutPhoneMethods(storeId: string): Promise<PhoneCodeMethod[]> {
  return inStore(storeId, async (tx) => {
    const ctx = { tx, storeId }
    if (!(await storeCheckoutSettings(ctx)).phoneCode) return []
    if ((await loadCustomerAccountSettings(ctx)).checkout === 'account_required') return []
    if (devOtpEnabled()) return ['whatsapp', 'sms']
    return checkoutCodeMethods(await checkoutCodeReadiness(ctx, await codeChannelDeps(tx, storeId)))
  })
}

/** What the checkout page gives the form for a guest in India; null keeps today's checkout. */
export async function checkoutPhoneSetup(
  storeId: string,
  cartId: string,
  locale: string,
): Promise<CheckoutPhoneSetup | null> {
  const methods = await checkoutPhoneMethods(storeId)
  if (methods.length === 0) return null
  const verified = await inStore(storeId, (tx) =>
    verifiedCheckoutPhone({ tx, storeId }, cartId, settingsSecret()),
  )
  return { methods, waitSeconds: CHECKOUT_CODE_RESEND_MS / 1000, locale, verified }
}
