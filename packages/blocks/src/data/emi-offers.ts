/**
 * Shopper copy for the EMI & pay later app: the card under the price and its plans sheet
 * (`app-blocks/emi-offers-block.tsx`, `emi-plans-list.tsx`, `emi-plan-row.tsx`).
 * `@commerce/plugin-emi/copy` re-exports it for the app. Amounts arrive already formatted in
 * whole rupees (`emi-offers-view.ts`).
 */
export const emiOffersContent = {
  providers: { razorpay: 'Razorpay', snapmint: 'Snapmint', cashfree: 'Cashfree' },
  /** The small marks on the card. */
  marks: { snapmint: 'snapmint', upi: 'UPI', razorpay: 'Razorpay', cashfree: 'Cashfree' },
  badge: 'EMI',
  /** The card's amount from the provider's own plan: "₹675/month". */
  perMonth: (monthly: string) => `${monthly}/month`,
  /** The card's amount when it is worked out from the price: "from ₹675/month". */
  fromPerMonth: (monthly: string) => `from ${monthly}/month`,
  noExtraCost: 'No extra cost',
  viewPlans: 'View plans',
  /** The card as a screen reader hears it. */
  cardLabel: (amount: string) => `EMI ${amount}. View plans`,
  kicker: 'EMI & pay later',
  heading: (price: string) => `${price} in easy monthly parts`,
  tabs: { upi: 'UPI / Debit card', card: 'Credit card' },
  /** One plan row: "₹675" then "/month × 3". */
  months: (months: number) => `/month × ${months}`,
  today: (amount: string) => `${amount} today`,
  total: (amount: string) => `Total ${amount}`,
  /** What a plan adds to the price in total. */
  extra: (amount: string) => `+${amount}`,
  estimate: 'Worked out from the price. The lender sets the real amount.',
  checkout: 'You choose your plan at checkout. The final amount is set there.',
  close: 'Close',
} as const
