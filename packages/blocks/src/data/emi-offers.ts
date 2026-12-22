/**
 * Shopper copy for the EMI & offers app: the banner and offers line under the price, the one-line version
 * in the cart and at checkout, and the plans sheet (`app-blocks/emi-offers-block.tsx`,
 * `emi-offer-cards.tsx`, `emi-sheet.tsx`, `emi-row.tsx`). `@commerce/plugin-emi/copy`
 * re-exports it for the app. Amounts arrive already formatted in whole rupees
 * (`emi-offers-view.ts`).
 */
export const emiOffersContent = {
  providers: {
    razorpay: 'Razorpay EMI',
    snapmint: 'Snapmint',
    velocity: 'Velocity',
    cashfree: 'Cashfree EMI',
  },
  /** Who each group of plans comes from: the chip on every bank or lender in the sheet. */
  gateways: {
    razorpay: 'Razorpay',
    snapmint: 'Snapmint',
    velocity: 'Velocity',
    cashfree: 'Cashfree',
  },
  via: (gateway: string) => `via ${gateway}`,
  /**
   * The banner under the price (badge look, 17 Dec 2026). With Snapmint, EMI on UPI leads and card
   * EMI is a slim strip under it; without, card EMI leads.
   */
  banner: {
    upi: 'EMI on UPI',
    noCost: 'No Cost EMI',
    card: 'EMI on cards',
    from: 'From',
    perMonth: '/month',
    /** The tab on the banner's top edge. */
    tab: { upi: 'Recommended', noCost: 'No Cost EMI', card: 'Easy EMI' },
    /** The raised letters: "0%" only for a plan that adds nothing to the price. */
    mark: { zero: '0%', emi: 'EMI' },
    payNow: (amount: string) => `Pay ${amount} now`,
    noCard: 'No credit card',
    onCreditCards: 'Credit cards',
    onCards: 'Credit and debit cards',
    buyWithSnapmint: 'Buy on EMI with Snapmint',
    viewEmiPlans: 'View EMI plans',
    viewPlans: 'View plans',
    months: (n: number) => `(${n} months)`,
    /** The banner as a screen reader hears it. */
    label: (kind: string, monthly: string) => `${kind}, from ${monthly} a month. View plans`,
    /**
     * Velocity leading (22 Dec 2026), read as one line: "Pay in 3 of ₹3,334 with Velocity".
     * "No cost" only while the shop adds no fee for paying with Velocity.
     */
    parts: {
      tab: 'Pay later',
      mark: (parts: number) => `${parts}x`,
      lead: (parts: number) => `Pay in ${parts} of`,
      with: 'with Velocity',
      noCost: 'No cost',
      cta: 'Buy with Velocity',
      label: (parts: number, amount: string) =>
        `Pay in ${parts} of ${amount} with Velocity. View plans`,
    },
  },
  /** The card EMI line under the EMI on UPI banner. */
  cardLine: {
    text: 'Card EMI from',
    noCost: 'No cost',
    moreBanks: (n: number) => `+${n}`,
    label: (monthly: string) => `Card EMI from ${monthly} a month. View plans`,
  },
  /** The one-line version in the cart and at checkout. */
  line: (monthly: string) => `or ${monthly}/month with EMI`,
  lineNoCost: (monthly: string) => `or ${monthly}/month with No Cost EMI`,
  /** The one line when Velocity is the only plan for the price. */
  lineParts: (parts: number, amount: string) => `or pay in ${parts} of ${amount} with Velocity`,
  lineAction: 'View plans',
  /** The merchant's offers line. */
  offersMark: '%',
  razorpayName: 'Razorpay',
  securedBy: 'Secured by',
  securedNote: 'Your bank sets the final plan at payment',
  /** The sheet (2a desktop drawer, 2b phone bottom sheet). */
  title: 'EMI options',
  /** The sheet's title when it has an Offers tab too. */
  titleWithOffers: 'EMI & offers',
  subtitle: (product: string | null, price: string) => (product ? `${product} · ${price}` : price),
  /** The sheet's two tabs. */
  tabs: { plans: 'EMI plans', offers: 'Offers' },
  /** The EMI plans tab's sections, in order. */
  sections: {
    cardless: 'EMI on UPI',
    credit: 'Credit card EMI',
    debit: 'Debit card EMI',
    later: 'Pay later',
    /** Velocity's plan (22 Dec 2026). */
    parts: 'Pay in parts',
  },
  upiBadge: 'No credit card needed',
  upiIntro:
    'Pay the first part now by UPI, the rest each month by UPI AutoPay. Approval in about 30 seconds with your PAN.',
  debitIntro: 'For pre-approved debit cards.',
  partsIntro: 'Split the price into equal parts with Velocity. Velocity checks if you can use it.',
  laterAtPayment: 'More EMI on UPI and pay later options show at payment.',
  /** A bank's line under its name: "from ₹2,083/month · No cost". */
  rowFrom: (monthly: string) => `from ${monthly}/month`,
  rowNoCost: 'No cost',
  rowRate: (pct: string) => `${pct}% a year`,
  /** Velocity's line under its name: "3 parts of ₹3,334". */
  rowParts: (parts: number, amount: string) => `${parts} parts of ${amount}`,
  payNow: (amount: string) => `Pay ${amount} now, rest monthly`,
  table: { tenure: 'Months', monthly: 'Monthly', interest: 'Interest', total: 'Total' },
  /** Velocity's table heads: the plan and each part. */
  partsTable: { tenure: 'Plan', monthly: 'Each part' },
  /** The Interest column: a No cost tag, or what the plan adds ("+₹1,250"). */
  noCostTag: 'No cost',
  interestPlus: (amount: string) => `+${amount}`,
  months: (n: number) => `${n} months`,
  perMonthShort: '/mo',
  /** Velocity's table: "Pay in 3", each part's amount. */
  parts: (n: number) => `Pay in ${n}`,
  perPartShort: '/part',
  interest: (amount: string) => `Interest ${amount}`,
  notKnown: '–',
  moreBanks: (n: number) => `Show ${n} more banks`,
  noteNoCost:
    'No Cost EMI: the interest comes off as an instant discount. Your bank may charge GST on the interest and a processing fee.',
  noteCard: 'Your bank may charge GST on the interest and a processing fee.',
  noteSnapmint: 'Snapmint checks if you can use it in about 30 seconds. No paperwork.',
  noteVelocity: 'Velocity decides if you can use it, and you finish on its page.',
  estimate: 'Worked out from the price. The lender sets the real amount.',
  /** The picked plan at the bottom. */
  picked: (name: string, months: number) => `${name} · ${months} months`,
  pickedMonthly: (monthly: string) => `${monthly}/month`,
  pickedWithNow: (now: string, monthly: string) => `${now} now + ${monthly}/month`,
  pickedParts: (name: string, parts: number) => `${name} · Pay in ${parts}`,
  pickedPart: (amount: string) => `${amount} a part`,
  choose: 'Buy with this plan',
  chooseLabel: (months: number, provider: string) => `Buy with ${provider}, ${months} months`,
  choosing: 'Opening checkout…',
  /** The Buy button when the cart refused the item, or the add failed. */
  chooseFailed: 'Could not add this to your cart. Try Add to cart instead.',
  /** The fine print at the end of the EMI plans tab, naming the store's gateways. */
  fineGateways: (gateways: string, many: boolean) =>
    many
      ? `Plans come from your connected gateways: ${gateways}. The chip on each bank shows which one; the same bank can appear once per gateway. Your bank or lender sets the final plan at payment.`
      : `Plans come from ${gateways}. Your bank or lender sets the final plan at payment.`,
  /** "Razorpay and Snapmint", "Razorpay, Cashfree and Snapmint". */
  joinNames: (names: string[]) =>
    names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`,
  footerCheckout: 'Pick EMI when you pay. Your bank or lender sets the final plan.',
  /** The sheet's sticky Buy button (owner, 22 Dec 2026): buys like Buy it now, EMI picked. */
  buyWithEmi: 'Buy with EMI',
  /** Why "Buy with EMI" is off, the words the buy buttons use. */
  buyBlocked: {
    notSoldHere: 'Not available in your country',
    launching: 'Not out yet',
    priceComingSoon: 'Price coming soon',
    soldOut: 'Sold out',
  },
  close: 'Close',
  /** The Offers card under the price and the sheet's Offers tab (9 Dec 2026). */
  deals: {
    count: (n: number) => (n === 1 ? '1 offer' : `${n} offers`),
    saveUpTo: (amount: string) => `save up to ${amount}`,
    viewOffers: 'View offers',
    /** The offers line under the banner as a screen reader hears it. */
    lineLabel: (count: string, save: string | null) =>
      save ? `${count}, ${save}. View offers` : `${count}. View offers`,
    lead: 'Offers for this product. Discounts apply at checkout.',
    groups: {
      payment: 'Payment offers',
      discounts: 'Discounts',
      shipping: 'Shipping',
    },
    upiPercent: (pct: string) => `${pct}% off with UPI`,
    upiFixed: (amount: string) => `${amount} off with UPI`,
    upiDetail: (amount: string) => `Pay by UPI at checkout and you pay ${amount}.`,
    save: (amount: string) => `Save ${amount}`,
    percentOff: (pct: string) => `${pct}% off`,
    amountOff: (amount: string) => `${amount} off`,
    freeShippingCode: 'Free shipping',
    withCode: (code: string) => `with code ${code}`,
    automatic: 'Applied at checkout, no code needed',
    minOrder: (amount: string) => `On orders above ${amount}`,
    minItems: (n: number) => `When you buy ${n} or more`,
    shipsFree: 'Free shipping on this item',
    storeShipsFree: 'Free shipping on every order',
    addMore: (amount: string) => `Add ${amount} more for free shipping`,
    freeAbove: (amount: string) => `Free shipping on orders above ${amount}`,
    copy: 'Copy code',
    copied: 'Copied',
    copyLabel: (code: string) => `Copy code ${code}`,
    fine: 'Offers can change. The final price shows at checkout.',
  },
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
