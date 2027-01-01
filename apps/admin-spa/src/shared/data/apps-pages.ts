import { siteConfig } from '@commerce/config/site'

/**
 * Copy for the Apps pages copied from Shopify (owner, 1 Dec 2026): the Apps list's header and
 * menus, the in-admin App Store (`/apps/store`), the install page (`/apps/install`) and the
 * slim bar framing every app.
 */
export const appsPagesContent = {
  list: {
    appStore: 'App Store',
    developApps: 'Develop apps',
    /** Shopify's yellow banner over the list, for apps that cannot do their job right now. */
    attention: {
      title: (names: string, n: number) =>
        n === 1 ? `${names} needs your attention` : `${names} need your attention`,
      body: 'Open the app to connect its account or fix the problem it reports.',
      action: (name: string) => `Open ${name}`,
    },
  },
  menu: {
    open: 'Open app',
    details: 'View details',
    manage: 'Manage app',
    support: 'Get support',
    pin: 'Pin to sidebar',
    unpin: 'Unpin from sidebar',
    pinned: (name: string) => `${name} pinned to the sidebar`,
    unpinned: (name: string) => `${name} unpinned from the sidebar`,
  },
  store: {
    title: 'App Store',
    back: 'Apps',
    summary: (n: number) =>
      n === 1
        ? `1 app made for ${siteConfig.brand.name} stores`
        : `${n} apps made for ${siteConfig.brand.name} stores`,
    search: 'Search apps',
    all: 'All',
    picked: 'Picked for you',
    /** "Top shipping app" over the first app of a category. */
    top: (category: string) => `Top ${category.toLowerCase()} app`,
    topBody: {
      shipping: 'Book couriers and print labels without leaving your orders.',
      payments: 'Take UPI, cards and netbanking at checkout.',
      marketing: 'Bring shoppers back and turn browsers into buyers.',
      invoicing: 'GST invoices and returns, ready when the order is paid.',
      operations: 'Run the day to day of your store with less clicking.',
      messages: 'Talk to customers where they already are.',
      analytics: 'See where visitors come from and what they do.',
      search: 'Help shoppers find the right product fast.',
      storage: 'Keep your files where you want them.',
      migration: 'Bring your products, customers and orders across.',
    } as Record<string, string>,
    more: 'More apps your business might need',
    madeBy: `Made by ${siteConfig.brand.name}`,
    connections: 'Connect your other services',
    results: (n: number) => (n === 1 ? '1 app' : `${n} apps`),
    discover: 'Discover more in the',
    discoverLink: `${siteConfig.brand.name} App Store`,
    free: 'Free',
    included: (plan: string) => `Included in your ${plan} plan`,
    bought: 'Bought',
    paid: (price: string) => `${price} / month`,
    installed: 'Installed',
    install: (name: string) => `Install ${name}`,
    open: (name: string) => `Open ${name}`,
    empty: {
      heading: (query: string) => `No app matches “${query}”`,
      body: 'Try another word, or browse a category.',
    },
    loadFailed: 'Could not load the apps. Try again in a minute.',
    retry: 'Try again',
  },
  install: {
    back: 'App Store',
    title: (name: string) => `Install ${name}`,
    by: (maker: string) => `by ${maker}`,
    /** Shopify's "Access needed": what the app reads and what it changes. */
    access: 'This app will be able to',
    view: 'View store data',
    viewEdit: 'View and edit store data',
    does: 'What it adds',
    privacy: 'Privacy details',
    shares: (company: string) => `What ${company} receives`,
    noShares: 'Nothing leaves your store: it runs inside it.',
    nothingElse: 'It cannot see your passwords or change your staff.',
    plan: 'Plan',
    free: 'Free on every plan.',
    included: (plan: string) => `Included in your ${plan} plan.`,
    bought: (until: string) => `Paid until ${until}.`,
    buy: (price: string, plan: string) =>
      `${price} / month + 18% GST, or included from the ${plan} plan.`,
    connectFirst: (name: string) =>
      `Installing asks for your ${name} account details first, so the app works from day one.`,
    cancel: 'Cancel',
    install: 'Install',
    buyAndInstall: 'Buy and install',
    connectAndInstall: 'Connect and install',
    failed: 'Could not install the app',
    unknown: {
      heading: 'This app is not available',
      body: 'It may have been removed, or the link is mistyped.',
      action: 'Browse the App Store',
    },
    loadFailed: 'Could not load this app. Try again in a minute.',
  },
  frame: {
    menu: (name: string) => `More actions for ${name}`,
    settings: 'Settings',
    uninstall: 'Uninstall',
  },
} as const
