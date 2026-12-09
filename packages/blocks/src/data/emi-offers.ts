/**
 * Shopper copy for the EMI & pay later app: the two cards under the price, the one-line version
 * in the cart and at checkout, and the plans sheet (`app-blocks/emi-offers-block.tsx`,
 * `emi-offer-cards.tsx`, `emi-sheet.tsx`, `emi-bank-row.tsx`). `@commerce/plugin-emi/copy`
 * re-exports it for the app. Amounts arrive already formatted in whole rupees
 * (`emi-offers-view.ts`).
 */
export const emiOffersContent = {
  providers: { razorpay: 'Razorpay EMI', snapmint: 'Snapmint', cashfree: 'Cashfree EMI' },
  /** The cards under the price (Figma "EMI · Redesign" 1a, 1b). */
  cards: {
    noCost: 'No Cost EMI',
    card: 'EMI on cards',
    cardless: 'Cardless EMI · Pay later',
    from: 'from',
    perMonth: '/month',
    moreBanks: (n: number) => `+${n} banks`,
    viewPlans: 'View plans',
    /** The card as a screen reader hears it. */
    cardLabel: (kind: string, monthly: string) => `${kind}, from ${monthly} a month. View plans`,
  },
  /** The one-line version in the cart and at checkout. */
  line: (monthly: string) => `or ${monthly}/month with EMI`,
  lineNoCost: (monthly: string) => `or ${monthly}/month with No Cost EMI`,
  lineAction: 'View plans',
  /** The merchant's offers line. */
  offersMark: '%',
  razorpayName: 'Razorpay',
  securedBy: 'Secured by',
  securedNote: 'Your bank sets the final plan at payment',
  /** The sheet (2a desktop drawer, 2b phone bottom sheet). */
  title: 'EMI options',
  subtitle: (product: string | null, price: string) => (product ? `${product} · ${price}` : price),
  tabs: { credit: 'Credit card EMI', debit: 'Debit card EMI', cardless: 'Cardless & Pay later' },
  /** Short tab names on phones. */
  tabsShort: { credit: 'Credit card', debit: 'Debit card', cardless: 'Cardless & Pay later' },
  noCostOn: (months: string) => `on ${months} months. Pick your bank.`,
  pickBank: 'Pick your bank to see its plans.',
  cardlessIntro: 'No credit card needed. Pay by UPI or debit card.',
  laterAtPayment: 'More cardless EMI and pay later options show at payment, through Razorpay.',
  /** A row before it is opened: "from ₹1,304/mo". */
  rowFrom: (monthly: string) => `from ${monthly}/mo`,
  payNow: (amount: string) => `Pay ${amount} now, rest monthly`,
  table: { tenure: 'Tenure', monthly: 'Monthly', interest: 'Interest', total: 'Total' },
  months: (n: number) => `${n} months`,
  perMonthShort: '/mo',
  interest: (amount: string) => `Interest ${amount}`,
  notKnown: '–',
  moreBanks: (n: number) => `Show ${n} more banks`,
  noteNoCost:
    'No Cost EMI: the interest comes off as an instant discount. Your bank may charge GST on the interest and a processing fee.',
  noteCard: 'Your bank may charge GST on the interest and a processing fee.',
  noteSnapmint: 'Snapmint checks if you can use it in about 30 seconds. No paperwork.',
  estimate: 'Worked out from the price. The lender sets the real amount.',
  /** The picked plan at the bottom. */
  picked: (name: string, months: number) => `${name} · ${months} months`,
  pickedMonthly: (monthly: string) => `${monthly}/month`,
  pickedWithNow: (now: string, monthly: string) => `${now} now + ${monthly}/month`,
  choose: 'Buy with this plan',
  chooseLabel: (months: number, provider: string) => `Buy with ${provider}, ${months} months`,
  choosing: 'Opening checkout…',
  /** The Buy button when the cart refused the item, or the add failed. */
  chooseFailed: 'Could not add this to your cart. Try Add to cart instead.',
  footer: 'Plans come from Razorpay; your bank sets the final plan.',
  footerCheckout: 'Pick EMI when you pay. Your bank or lender sets the final plan.',
  close: 'Close',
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
    CNRB: 'Canara Bank',
    IDIB: 'Indian Bank',
    IOBA: 'Indian Overseas Bank',
    KARB: 'Karnataka Bank',
    MAHB: 'Bank of Maharashtra',
    PSIB: 'Punjab & Sind Bank',
    SIBL: 'South Indian Bank',
    UBIN: 'Union Bank of India',
    UCBA: 'UCO Bank',
  } as Record<string, string>,
} as const
