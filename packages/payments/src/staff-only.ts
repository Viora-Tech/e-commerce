/**
 * SOURCE OF TRUTH KEYWORDS: staffOnlyNow, providersForBuyer, testStaffOnly
 * WHAT: "test mode = staff only" for a payment provider that declares `testStaffOnly`: on its
 * sandbox keys it is offered only to the store's staff (signed in on the shop with "Sign in as
 * customer"), never to shoppers. WHY: the merchant tries a gateway's sandbox on the live shop
 * without a shopper ever picking a payment that moves no money. The storefront filters checkout's
 * ways to pay with it and refuses the payment server-side for anyone else.
 */
import type { PaymentProvider } from './types'

type StaffOnlyFields = Pick<PaymentProvider, 'mode' | 'testStaffOnly'>

/** True while this provider is offered to staff only: it declares it, and runs on test keys. */
export function staffOnlyNow(provider: StaffOnlyFields): boolean {
  return provider.testStaffOnly === true && provider.mode === 'test'
}

/** The providers this buyer may see and pay with: staff see all, shoppers lose staff-only ones. */
export function providersForBuyer<T extends StaffOnlyFields>(
  providers: readonly T[],
  buyer: { staff: boolean },
): T[] {
  return buyer.staff ? [...providers] : providers.filter((p) => !staffOnlyNow(p))
}
