/** SOURCE OF TRUTH: what the checkout phone code's actions and page pass to the form — WHAT: the shapes shared by `checkout-phone-actions.ts` (server) and `use-checkout-phone.ts` (browser) / WHY: both sides name the same outcomes, and the browser imports no server code */
import type { LastCheckoutAddress } from '@commerce/core'

export type PhoneCodeMethod = 'whatsapp' | 'sms'

/**
 * A code asked for. `sent`: on its way, by `method`. `wait`: one went out a moment ago, use that.
 * `failed`: nothing could be sent (too many tries, or the message app refused); the shopper goes
 * on without one. Never says whether the shop knows the number.
 */
export type PhoneCodeAsked =
  | { kind: 'sent'; method: PhoneCodeMethod }
  | { kind: 'wait' }
  | { kind: 'failed' }

/** A code checked. `saved` is null when this shop has no address for the number. */
export type PhoneCodeChecked =
  | { ok: true; saved: LastCheckoutAddress | null }
  | { ok: false; reason: 'wrong' | 'locked' }

/** The phone code step, when the store has it on and can send codes; the checkout gets null else. */
export type CheckoutPhoneSetup = {
  /** Ways a code can go out, the first one first. */
  methods: PhoneCodeMethod[]
  /** Seconds before another code may be asked for. */
  waitSeconds: number
  /** The page's language, for this step's words. */
  locale: string
  /** A number checked on this cart within the hour (a reload), with its last address. */
  verified: { mobile: string; saved: LastCheckoutAddress | null } | null
}
