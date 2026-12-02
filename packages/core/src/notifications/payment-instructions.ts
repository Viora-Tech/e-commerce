/** SOURCE OF TRUTH: manual payment instructions — WHAT: how to pay a UPI / bank transfer order, as lines for the order email / WHY: the same details the thank-you page shows */

import { formatCurrencyMinor } from '@commerce/money'
import type { CheckoutSession, ManualInstructions } from '@commerce/payments'

/**
 * How to pay a manual UPI / bank transfer order, as plain lines for the order email: the
 * shop's UPI ID, its bank details, the reference to quote and the shop's own instructions
 * (audit #149). The same details the thank-you page shows.
 */
function manualInstructionLines(i: ManualInstructions): string[] {
  const lines: string[] = []
  if (i.upi) lines.push(`UPI ID: ${i.upi.id} (${i.upi.payeeName})`)
  if (i.bank) {
    lines.push(
      `Bank: ${i.bank.bankName}, account ${i.bank.accountNumber} (${i.bank.accountName}), IFSC ${i.bank.ifsc}`,
    )
  }
  // Markets: a transfer abroad, to the shop's account in the shopper's currency.
  if (i.intlBank) {
    const a = i.intlBank
    if (i.amount) lines.push(`Amount: ${formatCurrencyMinor(i.amount.amountMinor, i.amount.currency)}`)
    lines.push(`Bank: ${a.bankName}, account ${a.accountNumber} (${a.accountHolder})`)
    if (a.routingCode) lines.push(`Routing code: ${a.routingCode}`)
    if (a.swift) lines.push(`SWIFT / BIC: ${a.swift}`)
  }
  lines.push(`Reference: ${i.reference}`)
  for (const note of (i.note ?? '').split('\n')) if (note.trim()) lines.push(note.trim())
  return lines
}

/** The lines for a stored checkout session, or undefined when it is not a manual transfer. */
export function paymentInstructionsOf(session: unknown): string[] | undefined {
  const s = session as CheckoutSession | null | undefined
  return s?.kind === 'manual' ? manualInstructionLines(s.instructions) : undefined
}
