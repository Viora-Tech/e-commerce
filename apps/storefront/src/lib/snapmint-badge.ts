import { checkoutContent } from '@/data/checkout'

/**
 * The pill beside Snapmint at checkout (owner, 22 Dec 2026): "No-cost EMI on UPI" only when the
 * shop adds no fee for paying with Snapmint; with a fee (the row's "+5%", the summary's
 * "Snapmint Fee") it says "EMI on UPI". A discount or no adjustment keeps "No-cost". The product
 * page's EMI sheet follows the same rule (`fee` in `@commerce/plugin-emi/offer-for`).
 */
export function snapmintBadge(adjustment: { value: number } | null | undefined): string {
  const methods = checkoutContent.methods
  return (adjustment?.value ?? 0) > 0 ? methods.snapmintBadgeFee : methods.snapmintBadge
}
