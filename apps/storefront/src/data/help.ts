/**
 * The shop's Help page, `/help` (Figma 1435:15168: FAQ 1442:16383, Contact us 1442:16474). The
 * starter questions are written from the shop's own settings (`lib/help-faq.ts`) and show until
 * the merchant adds an "FAQ" content type with entries in Content › Content types. Hindi in
 * `data/hi/help.ts`; pick the words with `helpWords(locale)`.
 */

export const helpContent = {
  metaTitle: 'Help',
  metaDescription: (store: string) =>
    `Answers about ${store} orders, delivery, payments, returns and warranty, and how to reach us.`,
  back: 'Account',
  title: 'Help',
  intro: 'Quick answers, or talk to a person.',
  tabsLabel: 'Help',
  tabs: { faq: 'FAQ', contact: 'Contact us' },

  faq: {
    all: 'All',
    topicsLabel: 'Topics',
    search: 'Search questions',
    clear: 'Clear search',
    /** Read out after the list changes; `{n}` is the count. Plain strings: the FAQ tab is a client component. */
    foundOne: '1 question',
    found: '{n} questions',
    none: 'No questions match that.',
    noneHint: 'Try other words, or ask us directly.',
  },

  still: {
    title: 'Still need help?',
    body: 'Message us on WhatsApp, Mon to Sat, 10 am to 7 pm.',
    bodyNoChat: 'Write to us or call, and a person from our team will help.',
    whatsapp: 'Chat on WhatsApp',
    contact: 'Contact us',
  },

  contact: {
    whatsapp: 'WhatsApp',
    whatsappHint: 'Chat with us',
    email: 'Email',
    emailHint: 'We reply within a working day',
    call: 'Call us',
    callHint: 'Mon to Sat, 10 am to 7 pm',
    none: 'Contact details are not set up yet.',
    orderTip:
      'About an order? Open it from Orders and use "Need help with this order?" so we see the order details right away.',
    orders: 'Go to Orders',
  },

  /** Topic names of the starter questions; a merchant's own entries bring their own. */
  topics: {
    orders: 'Orders',
    delivery: 'Delivery',
    payments: 'Payments',
    returns: 'Returns',
    warranty: 'Warranty',
  },

  /** Words the starter answers are built from. */
  words: {
    /** ISO weekday 1 (Monday) to 7 (Sunday). */
    days: ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    dayRange: (from: string, to: string) => `${from} to ${to}`,
    dayList: (days: string[]) =>
      days.length < 2 ? (days[0] ?? '') : `${days.slice(0, -1).join(', ')} and ${days.at(-1)}`,
    /** "2 pm", "11:30 am". */
    time: (hour: number, minute: number) => {
      const h = hour % 12 === 0 ? 12 : hour % 12
      const m = minute ? `:${String(minute).padStart(2, '0')}` : ''
      return `${h}${m} ${hour < 12 ? 'am' : 'pm'}`
    },
    cover: (length: number, unit: 'days' | 'months' | 'years') => {
      if (unit === 'months' && length % 12 === 0) {
        const years = length / 12
        return years === 1 ? '1 year' : `${years} years`
      }
      const one = { days: 'day', months: 'month', years: 'year' }[unit]
      return length === 1 ? `1 ${one}` : `${length} ${unit}`
    },
  },

  /** The starter questions; answers that depend on a setting take it as an argument. */
  starter: {
    track: {
      q: 'How do I track my order?',
      a: 'Signed in, open Orders in your account and pick the order to see each step and the courier tracking. Ordered as a guest? Use Track order with your order number and the email or mobile number you used.',
    },
    ship: {
      q: 'When will my order ship?',
      a: (cutoff: string, days: string) =>
        `Orders placed before ${cutoff} on a working day (${days}) usually leave the same day. Later orders leave on the next working day. We send you the tracking link when it ships.`,
    },
    transit: {
      q: 'How long does delivery take?',
      a: (min: number, max: number) =>
        `Usually ${min} to ${max} days after it ships, depending on your PIN code. Checkout shows when your order should arrive before you pay. Remote areas can take a little longer.`,
    },
    address: {
      q: 'Can I change my address after ordering?',
      a: (self: boolean): string =>
        self
          ? 'Yes, until the order is packed. Open the order in your account and tap Change address.'
          : 'Message us with your order number as soon as you can. We can change it until the order ships.',
    },
    cancel: {
      q: 'How do I cancel an order?',
      a: (self: boolean): string =>
        self
          ? 'Open the order in your account and tap Cancel order before it is packed. Unpaid and cash on delivery orders are cancelled at once. For a paid order, our team cancels it and refunds you.'
          : 'Message us with your order number as soon as you can. We can cancel it until it ships, and a paid order is refunded.',
    },
    cod: {
      q: 'Can I pay cash on delivery?',
      a: (limit: string | null) =>
        `Yes, on most PIN codes${limit ? ` for orders up to ${limit}` : ''}. Pick Cash on delivery at checkout. Any cash on delivery fee is shown before you place the order.`,
      off: 'Not right now. Please pay online at checkout.',
    },
    emi: {
      q: 'Can I pay in EMI?',
      a: 'Yes, on eligible products. Look for the EMI line under the price, then pick EMI or pay later at checkout. You see the monthly amount before you pay.',
    },
    returns: {
      q: 'Can I return an item?',
      a: (days: number) =>
        `Yes, within ${days} ${days === 1 ? 'day' : 'days'} of delivery. Open the order in your account and tap Start return, or use the Returns page with your order number. We refund you once the item is back and checked.`,
      off: 'Returns are not open online right now. Contact us with your order number and a few photos of the item, and we will sort it out.',
    },
    warranty: {
      q: 'Is there a warranty?',
      a: (cover: string) =>
        `Most products come with a ${cover} warranty from delivery. Some brands give longer cover, and some accessories have none. The product page shows the warranty for each item.`,
    },
    claim: {
      q: 'How do I make a warranty claim?',
      a: 'Open the order in your account and tap Start claim. Tell us what is wrong and add photos or a video. We reply in the claim messages and keep you posted until it is fixed or replaced.',
    },
  },
}

export type HelpContent = typeof helpContent
