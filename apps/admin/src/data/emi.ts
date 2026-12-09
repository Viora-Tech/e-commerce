/** Copy for the EMI & pay later app's admin page (Figma "EMI · Redesign" frame 3). Plain words: merchants are not technical. */
export const emiContent = {
  title: 'EMI & pay later',
  subtitle:
    'Show shoppers they can pay in parts. Pick who gives the EMI, what each one offers, and where it shows.',
  save: 'Save',
  discard: 'Discard',
  unsaved: 'Unsaved changes',
  saved: 'Saved',
  failed: 'Could not save. Try again.',
  status: {
    ready: 'Live. Shoppers see EMI where you show it below.',
    off: 'Turned off. Shoppers do not see EMI offers.',
    noProvider: 'Turn on at least one provider below so shoppers see an EMI offer.',
    notReady:
      'None of the providers you turned on is ready yet. Each one below says what it needs.',
  },
  provider: {
    connected: 'Connected',
    notConnected: 'Not connected',
    emiOff: 'EMI off at checkout',
    showLabel: (name: string) => `Show ${name}`,
    emiOffHelp: 'Turn on EMI at checkout first, so shoppers can actually pay in parts.',
    openPayments: 'Open payment settings',
  },
  razorpay: {
    name: 'Razorpay EMI',
    help: 'Card EMI, cardless EMI and pay later inside Razorpay checkout.',
    kindsTitle: 'What shoppers can use',
    kindsHelp:
      'Turn off any type you do not want to show. Razorpay must also have it on for your account.',
    kinds: {
      credit: { label: 'Credit card EMI', help: 'Most banks · 3 to 24 months' },
      debit: { label: 'Debit card EMI', help: 'HDFC, ICICI, Axis, Kotak and more' },
      cardless: { label: 'Cardless EMI', help: 'No card needed · chosen at payment' },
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
    showUnderValue: 'Cardless EMI · Pay later',
    minLabel: 'Lowest order amount',
    minHelp: 'Snapmint approves orders from ₹1,500.',
    downLabel: 'Show the part paid now',
    downHelp: 'Shows “Pay ₹2,690 now, rest monthly” in the plans.',
    plansNote: 'Plans and tenures are set by your Snapmint deal.',
    open: 'Open Snapmint',
  },
  cashfree: {
    name: 'Cashfree EMI',
    help: 'Card EMI and pay later inside Cashfree checkout. Shows once Cashfree takes payments.',
    connect: 'Connect Cashfree',
  },
  where: {
    title: 'Where shoppers see it',
    help: 'The widget shows the lowest monthly amount from the providers turned on above.',
    enabled: { label: 'Show EMI to shoppers', help: 'Turn off to hide EMI everywhere at once.' },
    productPage: {
      label: 'Product page',
      help: 'Two cards under the price: card EMI and cardless EMI.',
    },
    cart: { label: 'Cart', help: 'One line under the total: “or ₹4,483/month with EMI”.' },
    checkout: {
      label: 'Checkout payment step',
      help: 'A plans line under the ways to pay. It only shows plans; payment is unchanged.',
    },
    tiles: {
      label: '“from ₹X/month” on product tiles',
      help: 'Small line under the price on collection and search pages. The theme’s EMI embed must allow it too.',
    },
    offersLine: {
      label: 'Offers line',
      help: 'Your own line under the cards, such as “Save up to ₹1,500 with HDFC card offers”.',
    },
    offersText: 'Offers line text',
    offersPlaceholder: 'Save up to ₹1,500 with HDFC and ICICI credit card offers',
    securedBy: {
      label: '“Secured by Razorpay” footer',
      help: 'Small trust line under the widget.',
    },
    minPrice: { label: 'Lowest product price', help: 'Cheaper products show nothing.' },
  },
  preview: {
    title: 'Live preview',
    product: (price: string) => `Sample product · ${price}`,
    noCost: 'No Cost EMI',
    card: 'EMI on cards',
    cardless: 'Cardless EMI · Pay later',
    from: 'from',
    perMonth: '/mo',
    more: (n: number) => `+${n}`,
    viewPlans: 'View plans',
    secured: 'Secured by Razorpay · Your bank sets the final plan',
    nothing: 'Nothing shows on this price with the providers and amounts you set.',
    note: 'Updates as you change settings. Amounts are worked out from the price; the bank or lender sets the final plan at payment.',
  },
  setup: {
    title: 'Setup',
    razorpay: { done: 'Razorpay connected', todo: 'Razorpay not connected' },
    razorpayEmi: { done: 'EMI turned on at checkout', todo: 'EMI off at checkout' },
    snapmint: { done: 'Snapmint connected', todo: 'Snapmint not connected (optional)' },
    cashfree: { done: 'Cashfree connected', todo: 'Cashfree not connected (optional)' },
  },
} as const
