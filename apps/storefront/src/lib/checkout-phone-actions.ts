'use server'

import 'server-only'

import { settingsSecret } from '@commerce/config'
import {
  channelPhone,
  deliverCustomerCode,
  forgetCheckoutPhone,
  requestCheckoutCode,
  verifyCheckoutCode,
} from '@commerce/core'
import { headers } from 'next/headers'
import { checkoutContext } from './checkout-context'
import { checkoutPhoneMethods } from './checkout-phone'
import type { PhoneCodeAsked, PhoneCodeChecked, PhoneCodeMethod } from './checkout-phone-result'
import { currentCustomer } from './customer-session'
import { devOtpEnabled, rememberDevOtp } from './dev-otp'
import { mayCheckPhoneCode, maySendPhoneCode } from './phone-code-limits'
import { codeChannelDeps } from './sign-in-methods'
import { inStore } from './store-context'

/**
 * The checkout's phone code: it only fills in the address of the last order for that number. It
 * signs nobody in. The store and cart come from the request, never from the browser. Codes,
 * numbers and addresses are never written to a log.
 */

const FAILED = { kind: 'failed' } as const

/** The guest's checkout this request belongs to; null when signed in or without a cart. */
async function guestCheckout() {
  const ctx = await checkoutContext()
  if (!ctx || (await currentCustomer(ctx.storeId))) return null
  return ctx
}

/** Send a code by `method`; a message that cannot go by WhatsApp goes by SMS when the store has it. */
export async function requestCheckoutCodeAction(
  phone: string,
  method: PhoneCodeMethod,
): Promise<PhoneCodeAsked> {
  const at = await guestCheckout()
  if (!at || typeof phone !== 'string') return FAILED
  const { storeId, cartId } = at
  const methods = await checkoutPhoneMethods(storeId)
  if (!methods.includes(method)) return FAILED
  if (!(await maySendPhoneCode(storeId, phone, await headers()))) return FAILED
  const asked = await inStore(storeId, (tx) =>
    requestCheckoutCode({ tx, storeId }, { cartId, phone, method }),
  )
  if (!asked.ok) return asked.reason === 'too_soon' ? { kind: 'wait' } : FAILED
  if (devOtpEnabled()) {
    // Read it at /api/dev/otp?email=checkout:<mobile>; no message leaves a development machine.
    rememberDevOtp(storeId, `checkout:${asked.mobile}`, asked.code)
    return { kind: 'sent', method }
  }
  for (const by of methods.slice(methods.indexOf(method))) {
    const sent = await inStore(storeId, async (tx) =>
      deliverCustomerCode(
        { tx, storeId },
        {
          method: by,
          code: asked.code,
          storeName: asked.storeName,
          to: { phone: channelPhone(asked.mobile) },
          template: 'login_code',
        },
        await codeChannelDeps(tx, storeId),
      ),
    ).catch(() => 0)
    if (sent > 0) return { kind: 'sent', method: by }
  }
  return FAILED
}

/** Check a code for this number on this checkout; the right one brings the last address. */
export async function verifyCheckoutCodeAction(
  phone: string,
  code: string,
): Promise<PhoneCodeChecked> {
  const at = await guestCheckout()
  if (!at || typeof phone !== 'string') return { ok: false, reason: 'wrong' }
  const { storeId, cartId } = at
  if ((await checkoutPhoneMethods(storeId)).length === 0) return { ok: false, reason: 'locked' }
  if (!(await mayCheckPhoneCode('checkout-code-verify', storeId, phone, await headers()))) {
    return { ok: false, reason: 'locked' }
  }
  const r = await inStore(storeId, (tx) =>
    verifyCheckoutCode({ tx, storeId }, { cartId, phone, code }, settingsSecret()),
  )
  if (r.ok) return { ok: true, saved: r.saved }
  return { ok: false, reason: r.reason === 'locked' ? 'locked' : 'wrong' }
}

/** The shopper changed the number: this cart no longer counts it as checked. */
export async function forgetCheckoutPhoneAction(): Promise<void> {
  const at = await checkoutContext()
  if (!at) return
  await inStore(at.storeId, (tx) =>
    forgetCheckoutPhone({ tx, storeId: at.storeId }, at.cartId),
  ).catch(() => undefined)
}
