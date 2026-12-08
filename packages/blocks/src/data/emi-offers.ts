/**
 * Shopper copy for the EMI & pay later app: the line under the price and its plans sheet
 * (`app-blocks/emi-offers-block.tsx`, `emi-plans-list.tsx`, `emi-plan-row.tsx`).
 * `@commerce/plugin-emi/copy` re-exports it for the app. Amounts arrive already formatted in
 * whole rupees (`emi-offers-view.ts`).
 */
export const emiOffersContent = {
  providers: { razorpay: 'Razorpay', snapmint: 'Snapmint', cashfree: 'Cashfree' },
  /** The small marks on the card. */
  marks: { snapmint: 'snapmint', upi: 'UPI', razorpay: 'Razorpay', cashfree: 'Cashfree' },
  /** The line under the price, as Razorpay's Affordability Widget words it: "EMI from ₹675/month". */
  lineFrom: (monthly: string) => `EMI from ${monthly}/month`,
  /** The line when its plan adds nothing to the price. */
  noCostEmi: 'No cost EMI available',
  noExtraCost: 'No extra cost',
  viewPlans: 'View plans',
  /** The line as a screen reader hears it. */
  cardLabel: (amount: string) => `${amount}. View plans`,
  kicker: 'EMI & pay later',
  heading: (price: string) => `${price} in easy monthly parts`,
  tabs: { card: 'Card EMI', cardless: 'Cardless EMI / Pay later' },
  /** Under each tab's name: how it is paid. */
  tabNotes: { card: 'Credit and debit cards', cardless: 'Pay by UPI' },
  /** Card EMI: credit and debit card banks apart. */
  cardKinds: { credit: 'Credit card', debit: 'Debit card' },
  /** A bank's row before it is opened: "from ₹675/month". */
  bankFrom: (monthly: string) => `from ${monthly}/month`,
  /** Razorpay's bank codes as shoppers know them; an unknown code shows as it is. */
  banks: {
    HDFC: 'HDFC Bank',
    ICIC: 'ICICI Bank',
    UTIB: 'Axis Bank',
    SBIN: 'SBI',
    KKBK: 'Kotak Mahindra Bank',
    INDB: 'IndusInd Bank',
    RATN: 'RBL Bank',
    YESB: 'Yes Bank',
    BARB: 'Bank of Baroda',
    SCBL: 'Standard Chartered',
    CITI: 'Citibank',
    HSBC: 'HSBC',
    AMEX: 'American Express',
    IDFB: 'IDFC FIRST Bank',
    FDRL: 'Federal Bank',
    AUBL: 'AU Small Finance Bank',
    BKID: 'Bank of India',
    PUNB: 'Punjab National Bank',
    DBSS: 'DBS Bank',
    JAKA: 'J&K Bank',
    BAJAJ: 'Bajaj Finserv',
    ONECARD: 'OneCard',
  } as Record<string, string>,
  /** One plan's facts for card EMI: "Interest ₹212 (15% p.a.)". */
  interest: (amount: string, rate: number) => `Interest ${amount} (${rate}% p.a.)`,
  /** The button on each plan: puts the item in the cart and opens checkout on this way to pay. */
  choose: 'Buy with this plan',
  chooseLabel: (months: number, provider: string) => `Buy with ${provider}, ${months} months`,
  choosing: 'Opening checkout…',
  /** A plan button when the cart refused the item, or the add failed. */
  chooseFailed: 'Could not add this to your cart. Try Add to cart instead.',
  /** One plan row: "₹675" then "/month × 3". */
  months: (months: number) => `/month × ${months}`,
  today: (amount: string) => `${amount} today`,
  total: (amount: string) => `Total ${amount}`,
  /** What a plan adds to the price in total. */
  extra: (amount: string) => `+${amount}`,
  estimate: 'Worked out from the price. The lender sets the real amount.',
  checkout: 'You choose your plan at checkout. The final amount is set there.',
  /** The foot when each plan has a Buy button. */
  checkoutPick:
    'Buy with a plan to open checkout with it picked. The bank or lender sets the final amount.',
  close: 'Close',
} as const
