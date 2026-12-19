import { type CheckoutPhoneCopy, checkoutPhoneContent } from '@/data/checkout-phone'
import { checkoutPhoneContentHi } from '@/data/hi/checkout-phone'
import type { PhoneCodeAsked, PhoneCodeMethod } from './checkout-phone-result'

/** The phone code step's words in the page's language. */
export const phoneCopy = (locale: string | undefined): CheckoutPhoneCopy =>
  locale === 'hi' ? checkoutPhoneContentHi : checkoutPhoneContent

/** The heading over the code: what happened to it, in one line. */
export function codeTitle(
  copy: CheckoutPhoneCopy,
  asked: PhoneCodeAsked | null,
  problem: 'wrong' | 'locked' | null,
): string {
  const t = copy.code.title
  if (problem) return t[problem]
  if (!asked || asked.kind === 'failed') return t.failed
  return asked.kind === 'wait' ? t.wait : t[asked.method]
}

/**
 * The other ways to get a code. While one is on its way only the other way is offered (or the
 * same one again when the store has just one); after a wrong code or a failed message, all.
 */
export function moreWays(
  methods: readonly PhoneCodeMethod[],
  asked: PhoneCodeAsked | null,
  problem: 'wrong' | 'locked' | null,
): PhoneCodeMethod[] {
  if (problem === 'locked') return []
  if (problem === 'wrong' || asked?.kind !== 'sent') return [...methods]
  const others = methods.filter((m) => m !== asked.method)
  return others.length > 0 ? others : [...methods]
}

/** "0:14" */
export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
