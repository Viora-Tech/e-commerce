/**
 * Shopper copy for the EMI & pay later app: the line under the price and its plans list
 * (`app-blocks/emi-offers-block.tsx`, `emi-plans-list.tsx`). `@commerce/plugin-emi/copy`
 * re-exports it for the app.
 */
export const emiOffersContent = {
  providers: { razorpay: 'Razorpay', snapmint: 'Snapmint', cashfree: 'Cashfree' },
  /** The line: the provider's own plan ("or ₹1,250/month with Snapmint EMI"). */
  line: (monthly: string, provider: string) => `or ${monthly}/month with ${provider} EMI`,
  /** The line when the figure is worked out from common tenures, not the provider's terms. */
  lineFrom: (monthly: string, provider: string) => `or from ${monthly}/month with ${provider} EMI`,
  viewPlans: 'View plans',
  heading: 'Pay in monthly instalments',
  forPrice: (price: string) => `Plans for ${price}`,
  /** One plan: "₹2,250/month × 3". */
  plan: (monthly: string, months: number) => `${monthly}/month × ${months}`,
  monthsLabel: (months: number) => `${months} months`,
  /** Snapmint's part paid at checkout. */
  downPayment: (amount: string) => `${amount} now`,
  noCost: 'No cost EMI',
  extra: (amount: string) => `${amount} more than the price in total`,
  from: (monthly: string) => `from ${monthly}/month`,
  estimate: 'Estimate. Your bank or lender sets the final plan at checkout.',
  checkout: 'Pick EMI at checkout to choose a plan.',
  close: 'Close',
} as const
