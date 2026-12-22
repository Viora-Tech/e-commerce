import { EMI_PAY_CHOICES, type EmiPayChoice } from '@commerce/blocks'
import { isLenderProvider } from '@commerce/core/emi'

/*
 * `?pay=` on the way into checkout: the EMI & pay later sheet's "Buy with this plan" asks
 * checkout to open with that way to pay picked (`/checkout/start?pay=snapmint`). The value rides
 * through the branded-origin hand-off (`/checkout/start` → `/c/<token>` → `/checkout`) and the
 * payment step starts on it when the store offers it for this cart. Anything else is ignored:
 * checkout then opens on its usual first way to pay.
 */

export type CheckoutPay = EmiPayChoice

/** The checkout way to pay (a payment provider id) each value picks. */
const METHOD_OF: Record<CheckoutPay, string> = {
  snapmint: 'snapmint',
  velocity: 'velocity',
  razorpay_emi: 'razorpay',
  cashfree_emi: 'cashfree',
}

/** A known `pay` value, or null for anything else (missing, repeated, unknown, wrong case). */
export function parseCheckoutPay(raw: unknown): CheckoutPay | null {
  return typeof raw === 'string' && (EMI_PAY_CHOICES as readonly string[]).includes(raw)
    ? (raw as CheckoutPay)
    : null
}

/** `?pay=…` to carry a value on to the next hop, or nothing. */
export function payQuery(pay: CheckoutPay | null | undefined): string {
  return pay ? `?pay=${pay}` : ''
}

/**
 * The way to pay checkout opens on for `pay`: its provider when the store offers it for this
 * cart, else null (checkout keeps its usual default).
 */
export function preselectedPayment(
  pay: CheckoutPay | null | undefined,
  offered: readonly string[],
): string | null {
  if (!pay) return null
  const id = METHOD_OF[pay]
  return offered.includes(id) ? id : null
}

/** Ways to pay checkout never moves a shopper to by itself: EMI adds a fee, cash is a choice. */
const ASKED_FOR_ONLY: ReadonlySet<string> = new Set(['snapmint', 'velocity', 'cod', 'manual'])

/**
 * The way to pay checkout opens on: the plan picked (`?pay=`), or, back from a payment that did
 * not go through, another gateway on offer. With no other gateway, a lender that failed gives
 * way to whatever else there is; a gateway stays picked, to try again. Null: the usual default,
 * or what this tab had.
 */
export function openingPayment(
  pay: CheckoutPay | null | undefined,
  failed: string | null | undefined,
  offered: readonly string[],
): string | null {
  const picked = preselectedPayment(pay, offered)
  if (picked || !failed) return picked
  const others = offered.filter((id) => id !== failed)
  const gateway = others.find((id) => !ASKED_FOR_ONLY.has(id))
  return gateway ?? (isLenderProvider(failed) ? (others[0] ?? null) : null)
}

/**
 * Card EMI asked for: Razorpay's own window should open on EMI (`razorpay-emi-first.ts`). Kept in
 * this tab's session storage between the checkout form and the pay page, which open on the same
 * origin; read once.
 */
const EMI_FIRST_KEY = 'commerce:razorpay-emi-first'

export function rememberEmiFirst(pay: CheckoutPay | null | undefined, store: Storage): void {
  try {
    if (pay === 'razorpay_emi') store.setItem(EMI_FIRST_KEY, '1')
    else store.removeItem(EMI_FIRST_KEY)
  } catch {
    // Storage off (private mode): Razorpay opens as usual.
  }
}

export function takeEmiFirst(store: Storage): boolean {
  try {
    const on = store.getItem(EMI_FIRST_KEY) === '1'
    store.removeItem(EMI_FIRST_KEY)
    return on
  } catch {
    return false
  }
}
