import type { LenderBlock } from '@/lib/payments'

/** Why a lender (Snapmint) cannot be picked for this order, said on its row (owner, 19 Dec 2026). */
export const lenderBlockContent: Record<LenderBlock, string> = {
  shopper: "You're not eligible for Snapmint EMI on this order. Please choose another way to pay.",
  amount: 'Snapmint EMI is for orders from ₹199 to ₹1,00,000. Please choose another way to pay.',
}

/** The same for Velocity's pay later; `amount` shows outside the limits the merchant set in its app. */
export const velocityBlockContent: Record<LenderBlock, string> = {
  shopper:
    "You're not eligible for Velocity pay later on this order. Please choose another way to pay.",
  amount: "Velocity pay later can't take this order amount. Please choose another way to pay.",
}
