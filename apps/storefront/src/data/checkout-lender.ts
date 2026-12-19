import type { LenderBlock } from '@/lib/payments'

/** Why a lender (Snapmint) cannot be picked for this order, said on its row (owner, 19 Dec 2026). */
export const lenderBlockContent: Record<LenderBlock, string> = {
  shopper: "You're not eligible for Snapmint EMI on this order. Please choose another way to pay.",
  amount: 'Snapmint EMI is for orders from ₹199 to ₹1,00,000. Please choose another way to pay.',
}
