/** SOURCE OF TRUTH: CANCEL_HAND_METHODS, cancelConfirmLabel — WHAT: Cancel order's "Already refunded another way" methods and the red button's words for what will happen / WHY: the owner refunded by UPI and could not record it from the cancel dialog (27 Dec 2026) */
import type { RefundRoute } from '@commerce/core'

/** How money already sent back by hand went, as the cancel dialog offers it. */
export const CANCEL_HAND_METHODS = ['upi', 'bank_transfer', 'cash', 'other'] as const
export type CancelHandMethod = (typeof CANCEL_HAND_METHODS)[number]

type ConfirmWords = {
  confirm: string
  confirmRefund: (amount: string) => string
  confirmCredit: (amount: string) => string
  confirmRecorded: (method: string) => string
}

/**
 * The red button's words: "Cancel and refund ₹8,075", "Cancel and give ₹8,075 store credit",
 * "Cancel, refund recorded (UPI)", or "Cancel order" when nothing goes back now.
 */
export function cancelConfirmLabel(
  words: ConfirmWords,
  input: { route: RefundRoute; refundAmount: string | null; methodLabel: string },
): string {
  if (input.refundAmount === null || input.route === 'none') return words.confirm
  if (input.route === 'manual') return words.confirmRecorded(input.methodLabel)
  if (input.route === 'store_credit') return words.confirmCredit(input.refundAmount)
  return words.confirmRefund(input.refundAmount)
}
