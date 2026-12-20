import type { ReturnedWhy } from '@commerce/core/returned-unpaid'

/** Checkout's words to a shopper whose payment did not go through (owner, 20 Dec 2026). */
export type CheckoutReturnedCopy = {
  /** The gateway when its name is not known. */
  fallbackName: string
  title: Record<ReturnedWhy, (gateway: string) => string>
  body: Record<ReturnedWhy, (gateway: string) => string>
  /** About money already taken; not said while the gateway is still checking. */
  money: string
  help: string
}

export const checkoutReturnedContent: CheckoutReturnedCopy = {
  fallbackName: 'the payment company',
  title: {
    declined: (g) => `Your payment with ${g} did not go through`,
    timeout: (g) => `Your payment with ${g} took too long`,
    unfinished: (g) => `Your payment with ${g} was not completed`,
    checking: (g) => `Your payment with ${g} is still being checked`,
  },
  body: {
    declined: () => 'Please choose another way to pay below. Your items and address are saved.',
    timeout: () =>
      'It timed out before it was finished. Please try again or choose another way to pay below.',
    unfinished: () =>
      'Please choose another way to pay below, or try again. Your items and address are saved.',
    checking: () =>
      'If you approved it or money left your account, please do not pay again. We will confirm your order by message. Otherwise, choose another way to pay below.',
  },
  money:
    'If any money left your account, your bank returns it, usually within 5 to 7 working days.',
  help: 'Need help? Message us on WhatsApp',
}
