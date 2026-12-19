/**
 * How often a phone code may be sent and checked, for signing in (`privacy-actions.ts`) and for
 * the checkout's address code (`checkout-phone-actions.ts`). Both count sends under the same
 * names, so asking in two places never doubles the messages one number can get.
 */
import 'server-only'

import { otpLimiterId } from '@commerce/core'
import { clientIp, rateLimited } from './rate-limit'

const TEN_MINUTES = 10 * 60 * 1000
const PHONE_SEND_RULE = { limit: 5, windowMs: TEN_MINUTES }
const IP_SEND_RULE = { limit: 20, windowMs: TEN_MINUTES }
const PHONE_VERIFY_RULE = { limit: 10, windowMs: TEN_MINUTES }
const IP_VERIFY_RULE = { limit: 40, windowMs: TEN_MINUTES }

/** Count one code sent to this number from this visitor; false when either had too many. */
export async function maySendPhoneCode(
  storeId: string,
  phone: string,
  headers: Headers,
): Promise<boolean> {
  const [byPhone, byIp] = await Promise.all([
    rateLimited('phone-code-send:phone', otpLimiterId(storeId, 'phone', phone), PHONE_SEND_RULE),
    rateLimited('phone-code-send:ip', clientIp(headers), IP_SEND_RULE),
  ])
  return byPhone.ok && byIp.ok
}

/** Count one code checked. `scope` keeps sign-in tries and checkout tries apart. */
export async function mayCheckPhoneCode(
  scope: 'phone-code-verify' | 'checkout-code-verify',
  storeId: string,
  phone: string,
  headers: Headers,
): Promise<boolean> {
  const [byPhone, byIp] = await Promise.all([
    rateLimited(`${scope}:phone`, otpLimiterId(storeId, 'phone', phone), PHONE_VERIFY_RULE),
    rateLimited(`${scope}:ip`, clientIp(headers), IP_VERIFY_RULE),
  ])
  return byPhone.ok && byIp.ok
}
