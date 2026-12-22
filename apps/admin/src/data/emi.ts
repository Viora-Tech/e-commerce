/**
 * Copy for the EMI & offers app's admin pages (Overview, Gateways, Placements, Offers; split from
 * one page on 10 Dec 2026). Plain words: merchants are not technical. What shoppers see is checked
 * against the storefront's v2 block (`packages/blocks/src/data/emi-offers.ts`).
 */
export const emiContent = {
  title: 'EMI & offers',
  subtitle:
    'Show shoppers they can pay in parts, and the offers they get. Pick who gives the EMI, what each one offers, and where it shows.',
  save: 'Save',
  discard: 'Discard',
  unsaved: 'Unsaved changes',
  saved: 'Saved',
  failed: 'Could not save. Try again.',
  /** Each page's header in the app frame. */
  pages: {
    overview: {
      title: 'Overview',
      summary: 'Whether EMI is live, what shoppers see, and why a product shows EMI or not.',
    },
    gateways: {
      title: 'Gateways',
      summary: 'Who gives the EMI, what each one offers, and from what order amount.',
    },
    placements: {
      title: 'Placements',
      summary: 'Where shoppers see EMI, and the lowest product price it shows on.',
    },
    offers: {
      title: 'Offers',
      summary: 'The offers shoppers see under the EMI banner on the product page.',
    },
  },
  status: {
    ready: 'Live. Shoppers see EMI where you show it in Placements.',
    off: 'Turned off. Shoppers do not see EMI offers. Turn it on in Placements.',
    noProvider: 'Turn on at least one gateway in Gateways so shoppers see an EMI offer.',
    notReady: 'None of the gateways you turned on is ready yet. Gateways says what each one needs.',
  },
  gateways: {
    title: 'Payment gateways',
    help: 'Open a gateway to see its settings. Gateways that still need setup are at the bottom.',
  },
  provider: {
    ready: 'Ready',
    off: 'Off',
    needsSetup: 'Needs setup',
    showLabel: (name: string) => `Show ${name}`,
    emiOffHelp: 'Turn on EMI at checkout first, so shoppers can actually pay in parts.',
    openPayments: 'Open payment settings',
  },
  razorpay: {
    name: 'Razorpay EMI',
    help: 'Card EMI, EMI on UPI and pay later inside Razorpay checkout.',
    kindsTitle: 'What shoppers can use',
    kindsHelp:
      'Turn off any type you do not want to show. Razorpay must also have it on for your account.',
    kinds: {
      credit: { label: 'Credit card EMI', help: 'Most banks · 3 to 24 months' },
      debit: { label: 'Debit card EMI', help: 'HDFC, ICICI, Axis, Kotak and more' },
      cardless: {
        label: 'EMI on UPI',
        help: 'Leads the product page line when on. No credit card needed: first part by UPI, the rest by UPI AutoPay.',
      },
      payLater: { label: 'Pay later', help: 'LazyPay, ICICI PayLater · pay in 15 days' },
    },
    minLabel: 'Lowest order amount',
    minHelp: 'Card EMI shows only on products at or above this. Most banks start at ₹3,000.',
    noCostLabel: 'No Cost EMI',
    noCostHelp:
      'You pay the bank’s interest, so shoppers pay only the price. Razorpay takes it from your payout.',
    months: (n: number) => `${n} months`,
    noCostNone: 'No month ticked: shoppers see the bank’s real interest.',
    noCostCost: (price: string, parts: string) =>
      `Cost to you on a ${price} order: about ${parts}.`,
    noCostPart: (amount: string, months: number) => `${amount} on ${months} months`,
    noCostNote:
      'This changes what the widget shows. Set the same No Cost EMI offer in your Razorpay dashboard so checkout charges match.',
    banksNote:
      'Banks and their rates come from your Razorpay account. No Cost EMI shows on every bank that offers the month.',
  },
  snapmint: {
    name: 'Snapmint',
    help: 'EMI on UPI and debit cards. No credit card needed.',
    showUnder: 'Show under',
    showUnderHelp: 'Which group shoppers find Snapmint in.',
    showUnderValue: 'EMI on UPI',
    minLabel: 'Lowest order amount',
    minHelp: 'Snapmint takes orders from ₹199 to ₹1,00,000.',
    downLabel: 'Show the part paid now',
    downHelp: 'Shows “Pay ₹2,690 now, rest monthly” in the plans.',
    plansNote: 'Plans and tenures are set by your Snapmint deal.',
    open: 'Open Snapmint',
  },
  velocity: {
    name: 'Velocity',
    help: 'Pay later in equal parts: “Pay in 3 of ₹X with Velocity”. The plan and order limits are set in the Velocity app.',
  },
  cashfree: {
    name: 'Cashfree EMI',
    help: 'Card EMI and pay later inside Cashfree checkout. Shows once Cashfree takes payments.',
    connect: 'Connect Cashfree',
  },
  where: {
    title: 'Where shoppers see it',
    help: 'Shoppers see the lowest monthly amount from the gateways you turned on.',
    enabled: { label: 'Show EMI to shoppers', help: 'Turn off to hide EMI everywhere at once.' },
    productPage: {
      label: 'Product page',
      help: 'A banner under the price with the lowest monthly amount. With Snapmint, EMI on UPI leads and card EMI is a line under it. View plans opens every plan.',
    },
    cart: {
      label: 'Cart',
      help: 'One line in the order summary: “or ₹4,483/month with EMI · View plans”.',
    },
    checkout: {
      label: 'Checkout payment step',
      help: 'One line under the ways to pay: “or ₹4,483/month with EMI · View plans”. It only shows plans; payment is unchanged.',
    },
    tiles: {
      label: '“or ₹X/month with EMI” on product tiles',
      help: 'A small line under the price on home, collection and search pages. The theme’s EMI embed must allow it too.',
    },
    offersLine: {
      label: 'Offers line',
      help: 'Your own line under the EMI banner, such as “Save up to ₹1,500 with HDFC card offers”.',
    },
    offersText: 'Offers line text',
    offersPlaceholder: 'Save up to ₹1,500 with HDFC and ICICI credit card offers',
    securedBy: {
      label: '“Secured by Razorpay” footer',
      help: 'A small line under the widget: “Secured by Razorpay · Your bank sets the final plan at payment”. Shows only with Razorpay on.',
    },
    minPrice: {
      label: 'Lowest product price',
      help: 'Cheaper products show no EMI. A gateway with a higher lowest order amount starts at its own amount.',
    },
  },
  offers: {
    title: 'Offers',
    help: 'A line under the EMI banner on the product page, “4 offers · save up to ₹404 · View offers”. It opens the Offers tab, listing each kind you turn on. Nothing shows while all are off.',
    payment: {
      label: 'Payment offers',
      help: 'Your UPI discount from payment settings, and the bank or card offers you add below.',
    },
    bankTitle: 'Bank and card offers',
    bankHelp: 'Shown as you type them. Set the real offer with your payment gateway too.',
    bankOfferTitle: 'Offer',
    bankOfferTitlePlaceholder: '10% off on HDFC credit cards',
    bankOfferDetail: 'Detail (optional)',
    bankOfferDetailPlaceholder: 'Up to ₹1,500 on orders above ₹5,000',
    addBankOffer: 'Add offer',
    removeBankOffer: (n: number) => `Remove offer ${n}`,
    discounts: {
      label: 'Discounts',
      help: 'Automatic discounts that apply to the product, and the codes you pick below. Only active codes within their dates show.',
    },
    codesTitle: 'Codes to show',
    codesHelp:
      'Shoppers see a code only if you pick it here, with a Copy code button. Other codes stay private.',
    addCode: 'Add a code',
    noCodes: 'No discount codes yet. Create one in Discounts.',
    codesFailed: 'Could not load your discount codes.',
    notLive: 'Not active now',
    removeCode: (code: string) => `Remove ${code}`,
    freeShipping: {
      label: 'Free shipping',
      help: '“Free shipping on this item” or “Add ₹X more for free shipping”, from your shipping rates. Hidden while the Delivery options app prices shipping.',
    },
  },
  preview: {
    title: 'Live preview',
    /** The sample product's name above its price (the price shows once, under it). */
    product: 'Sample product',
    nothing: 'Nothing shows on this price with the gateways and amounts you set.',
    note: 'The same banner and plans shoppers see, drawn from these settings. Amounts are worked out from the price; the bank or lender sets the final plan at payment. Your UPI discount, codes and shipping offers show on the store.',
  },
  /** "Shows from" beside the lowest product price, and on Overview. */
  showsFrom: {
    title: 'Where EMI starts',
    help: 'The lowest product price each gateway shows on.',
    row: (name: string, price: string) => `${name} shows from ${price}`,
    raised: (name: string, from: string, lowest: string, below: string) =>
      `${name} shows from ${from}; products from ${lowest} to ${below} show no ${name}.`,
    none: 'No gateway is turned on.',
  },
  /** Try a product (Overview). */
  tryProduct: {
    title: 'Try a product',
    help: 'Pick a product to see the EMI its page shows with your saved settings, or why it shows none.',
    search: 'Search products',
    searching: 'Searching…',
    checking: 'Checking this product…',
    noMatch: 'No products match.',
    failed: 'Could not check this product. Try again.',
    change: 'Pick another',
    price: (price: string) => `Price ${price}`,
    shows: 'Shoppers see this under the price:',
    showsNone: 'Shoppers see no EMI on this product.',
    estimate:
      'Amounts are worked out from the price. The store reads your real plans from Razorpay and Snapmint.',
    blocked: {
      off: 'EMI is turned off for the whole store (Placements).',
      'product-page-off': 'EMI is hidden on product pages (Placements).',
      'no-price': 'This product has no price yet.',
      'below-lowest': (lowest: string) =>
        `The price is below your lowest product price, ${lowest} (Placements).`,
    },
    providers: 'Each gateway',
    state: {
      shows: (monthly: string) => `Shows from ${monthly}/month`,
      'not-ticked': 'Turned off in Gateways',
      'not-connected': 'Not connected',
      'emi-off-at-checkout': 'EMI is off at checkout (Settings, Payments)',
      'below-min': (min: string) => `Below its lowest order amount, ${min} (Gateways)`,
      'no-plan': 'No plan at this price',
    },
  },
  setup: {
    title: 'Setup',
    razorpay: { done: 'Razorpay connected', todo: 'Razorpay not connected' },
    razorpayEmi: { done: 'EMI turned on at checkout', todo: 'EMI off at checkout' },
    snapmint: { done: 'Snapmint connected', todo: 'Snapmint not connected (optional)' },
    cashfree: { done: 'Cashfree connected', todo: 'Cashfree not connected (optional)' },
  },
} as const
