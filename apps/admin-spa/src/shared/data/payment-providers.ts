/** Settings → Payments' sections (providers, manual methods, configuration) and a provider's page. */
export const paymentProvidersContent = {
  overview: {
    providers: {
      heading: 'Payment providers',
      help: 'The companies that take online payments at checkout: UPI, cards, netbanking and wallets.',
      add: 'Add provider',
      empty: 'No payment provider yet',
      emptyHelp: 'Connect one to take UPI, cards and netbanking online.',
      choose: 'Choose a provider',
      main: 'Main',
      more: (n: number) => `+${n}`,
      order: 'Checkout order',
      orderHelp: 'Which provider checkout tries first, and which one is on',
    },
    manual: {
      heading: 'Manual payment methods',
      help: 'Shoppers pay you directly. You mark the order paid when the money arrives.',
      add: 'Method',
      all: 'All manual methods',
    },
    config: {
      heading: 'Payment configuration',
      help: 'How payments are taken and which ways to pay shoppers see.',
    },
  },
  status: {
    active: 'Active',
    inactive: 'Inactive',
    test: 'Test mode',
    attention: 'Needs attention',
  },
  provider: {
    manageKeys: 'Manage keys',
    more: 'More actions',
    makeMain: 'Make main provider',
    madeMain: (name: string) => `${name} is now tried first at checkout.`,
    makeMainFailed: 'Could not save. Try again.',
    mainHelp: 'Main provider: checkout tries it first.',
    notFound: 'This payment provider is not available in your shop.',
    notConnected: 'Not connected yet',
    about: {
      heading: (name: string) => `About ${name}`,
      fees: 'Fees',
      connection: 'Connection',
      lastPayment: 'Last payment',
      noPaymentsYet: 'No payments yet',
      /** Shopify's provider page: the account section's heading. */
      account: 'Connected account',
      status: 'Status',
    },
    methods: {
      heading: 'Payment methods',
      help: (name: string) =>
        `The ways to pay ${name} takes. Turning one off hides it at checkout for every provider.`,
      routedTo: (name: string) => `Checkout sends this to ${name}`,
      turnOn: (name: string) => `Turn ${name} on`,
      none: 'This provider does not list its ways to pay.',
      saved: 'Saved.',
      saveFailed: 'Could not save. Try again.',
    },
  },
} as const

/**
 * Settings → Payments → Add payment provider (Shopify's "Third-party payment providers" list and
 * a provider's page before it is connected). Translated in `data/hi/payment-providers.ts`.
 */
export const addProviderContent = {
  title: 'Payment providers',
  back: 'Payments',
  search: 'Filter payment providers',
  filter: 'Filter by payment method',
  clearFilter: 'Clear',
  noResults: 'No providers match',
  noResultsHelp: 'Try another word, or clear the payment method filter.',
  fees: (fees: string) => `Fees · ${fees}`,
  connected: 'Connected',
  comingSoon: 'Coming soon',
  open: (name: string) => `Open ${name}`,
  detail: {
    about: (name: string) => `About ${name}`,
    methods: 'Payment methods',
    methodsHelp: (name: string) => `The ways to pay ${name} takes at your checkout.`,
    connect: 'Connect',
    connecting: 'Opening…',
    comingSoonHelp: 'This provider is not available yet. It will appear here when it is.',
    learnMore: 'Setup guide',
  },
} as const
