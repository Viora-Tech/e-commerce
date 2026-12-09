/**
 * The row lists settings pages open on (Shopify's row list + detail pattern, #147): each row's
 * title and its current value in a few words. Page titles and detail copy stay in each page's
 * own `data/<feature>.ts`.
 */
export const settingsRowsContent = {
  needsFix: 'Needs a fix',
  notSet: 'Not set',
  on: 'On',
  off: 'Off',

  taxes: {
    back: 'GST & invoices',
    gstNumbers: 'GST numbers',
    gstCount: (n: number) => (n === 0 ? 'None added' : n === 1 ? '1 number' : `${n} numbers`),
    registration: 'GST registration',
    notRegistered: 'Not registered',
    charging: 'How you charge GST',
    composition: 'Composition scheme',
    rate: (rate: number, inclusive: boolean) =>
      `${rate}% · ${inclusive ? 'prices include GST' : 'added on top'}`,
    invoices: 'Invoice numbers',
    invoiceNext: (sample: string) => `Next: ${sample}`,
    einvoice: 'E-invoicing (IRN)',
    einvoiceValue: 'Coming soon',
    /** Shopify's section headings and each row's quiet line (owner, 1 Dec 2026). */
    registrationsHeading: 'Tax registrations',
    gstNumbersHint: 'Your GSTINs, one for each state you are registered in',
    registrationHint: 'The legal name and GSTIN on your invoices',
    calculationHeading: 'Tax calculation',
    chargingHint: 'The GST rate, and whether your prices include it',
    invoicesHeading: 'Invoices',
    invoicesHint: 'How your tax invoices are numbered',
    einvoiceHint: 'Invoice reference numbers from the GST portal',
  },

  notifications: {
    back: 'Notifications',
    customers: 'Customer messages',
    you: 'Messages to you',
    countOn: (on: number, total: number) => `${on} of ${total} on`,
    sender: 'Sender email',
    senderNotSet: 'Not set',
    sending: 'How messages are sent',
    email: 'Email',
    whatsapp: 'WhatsApp',
    notConnected: 'Not connected',
    advanced: 'Advanced',
    advancedValue: 'Developer log and email designs',
    /** Shopify's section headings and each row's quiet line (owner, 1 Dec 2026). */
    senderHeading: 'Sender email',
    sendingHint: 'The email and WhatsApp apps your messages go out through',
    messagesHeading: 'Messages',
    customersHint: 'Notify customers about order, shipping and account events',
    youHint: 'Notify you and your staff about new orders and store events',
    advancedHint: 'For developers: the message log and email designs',
  },

  policies: {
    back: 'Policies',
    list: 'Your policies',
    published: (n: number, total: number) => `${n} of ${total} published`,
    business: 'Business name on policies',
    grievance: 'Grievance officer',
    /** Shopify's section headings and each row's quiet line (owner, 1 Dec 2026). */
    returnsHeading: 'Return and cancellation rules',
    returnsHeadingHint: 'Set conditions and fees for return requests',
    returnsRow: 'Return rules',
    returnsHint: 'Who can return, by when, and what it costs',
    writtenHeading: 'Written policies',
    writtenHint: 'Shoppers find them in the footer of your online store and at checkout',
    detailsHeading: 'Policy details',
    businessHint: 'The legal name every policy prints',
    grievanceHint: 'Named in your policies, as Indian law asks',
  },

  returns: {
    back: 'Returns',
    requests: 'Online return requests',
    window: (days: number) => `On · ${days} days after delivery`,
    reasons: 'Return reasons',
    reasonsValue: (n: number, total: number) => `${n} of ${total}`,
    rules: 'Exchanges and auto-approval',
    exchanges: 'Exchanges',
    autoApprove: 'Auto-approval',
    refund: 'Refund suggestion',
    original: 'How they paid',
    storeCredit: 'Store credit',
    /** Shopify's section headings and each row's quiet line (owner, 1 Dec 2026). */
    rulesHeading: 'Return rules',
    rulesHeadingHint: 'Applied to delivered items in an order',
    requestsHint: 'Whether customers can ask for a return, and for how long',
    reasonsHint: 'The reasons customers pick from',
    rulesHint: 'Offer exchanges, and approve requests automatically',
    refundHeading: 'Refunds',
    refundHint: 'How the refund is suggested when you accept a return',
  },

  privacy: {
    back: 'Privacy & data requests',
    banner: 'Cookie banner',
    bannerValue: (version: number, total: number) =>
      `Version ${version} · ${total} answers in 30 days`,
    requests: 'Data requests',
    requestsValue: (open: number, overdue: number) =>
      open === 0 ? 'None open' : overdue > 0 ? `${open} open, ${overdue} late` : `${open} open`,
    grievance: 'Grievance officer',
    accounts: 'Customer accounts',
    accountsValue: 'Deleting an account',
    /** Shopify's section headings and each row's quiet line (owner, 1 Dec 2026). */
    settingsHeading: 'Privacy settings',
    policy: 'Privacy policy',
    policyHint: 'Published on your online store',
    bannerHint: 'Asks shoppers before analytics and marketing cookies',
    requestsHeading: 'Data requests',
    requestsHint: 'Customers asking to see, correct or delete their data',
    grievanceHint: 'Who customers contact with a privacy complaint',
    accountsHint: 'Customers can delete their account from their account page',
  },

  staff: {
    members: 'Members',
    membersValue: (n: number) => (n === 1 ? '1 person' : `${n} people`),
    invites: 'Pending invites',
    invitesValue: (n: number) => (n === 0 ? 'None' : `${n} waiting`),
    roles: 'Roles',
    rolesValue: (n: number) => (n === 1 ? '1 role' : `${n} roles`),
  },

  ai: {
    usage: 'This month’s use',
    features: 'AI features',
    featuresValue: (on: number, total: number, quality: string) =>
      `${on} of ${total} on · ${quality}`,
    privacy: 'What AI sees',
    privacyValue: 'Your data stays yours',
    activity: 'AI activity',
    activityValue: 'Every change, with Undo',
    /** Shopify-style section headings and each row's quiet line (owner, 1 Dec 2026). */
    usageHeading: 'Usage',
    usageHint: 'AI credits used this month, and buying more',
    featuresHeading: 'Features and privacy',
    featuresHint: 'Turn each AI helper on or off, and pick the writing quality',
    privacyHint: 'What the AI is shown, and what it never keeps',
    activityHeading: 'Activity',
    activityHint: 'Every change the AI made, with Undo',
  },

  costs: {
    ratesSet: (n: number, total: number) => `${n} of ${total} set`,
    noGateways: 'No gateways yet',
    /** Shopify-style section heading and each row's quiet line (owner, 1 Dec 2026). */
    heading: 'Costs counted in profit',
    methodsHint: 'What each way to pay costs you per order',
    gatewaysHint: 'Each payment gateway’s fee on an order',
    deliveryHint: 'What a parcel costs you when the courier’s bill is not in yet',
    codHint: 'What the courier charges to collect cash',
    messagesHint: 'What couriers charge for tracking WhatsApp/SMS on each parcel',
  },

  mcp: {
    connect: 'Connect an app',
    connectValue: 'Address and steps',
    apps: 'Connected apps',
    appsValue: (n: number) => (n === 0 ? 'None yet' : `${n} connected`),
    permissions: 'Permissions',
    permissionsValue: (changes: boolean, customers: boolean) =>
      `${changes ? 'Can make changes' : 'Read only'}${customers ? ' · sees customers' : ''}`,
    tokens: 'API tokens',
    tokensValue: (n: number) => (n === 0 ? 'None' : n === 1 ? '1 active' : `${n} active`),
    activity: 'Activity',
    activityValue: 'Every request an app made',
    /** Shopify-style section headings and each row's quiet line (owner, 1 Dec 2026). */
    setupHeading: 'Connect',
    connectHint: 'The server address and the steps for each AI app',
    appsHint: 'AI apps that signed in to your store',
    accessHeading: 'Access',
    permissionsHint: 'What connected apps may read and change',
    tokensHint: 'Keys for scripts and apps that cannot sign in',
    activityHeading: 'Activity',
  },

  billing: {
    autopayOn: 'UPI AutoPay on',
    payByLink: 'Pay by link',
    count: (n: number) => (n === 0 ? 'None yet' : String(n)),
    downgradeTo: (plan: string) => `Move to ${plan}`,
  },

  shipping: {
    back: 'Shipping & delivery',
    rates: 'Shipping rates',
    ratesValue: 'Zones, profiles and rates',
    packages: 'Packages',
    packagesValue: (n: number) =>
      n === 0 ? 'None saved' : n === 1 ? '1 package' : `${n} packages`,
    dispatch: 'Dispatch',
    dispatchValue: (pincode: string, cutoff: string) => `From ${pincode} · orders by ${cutoff}`,
    /** No PIN code saved yet: the 110001 the page would show is only a placeholder (#66). */
    dispatchNotSet: 'PIN code to ship from not set',
    split: 'Split shipping',
    splitValue: (n: number) => (n === 1 ? 'Never split' : `Up to ${n} parcels`),
    courier: 'Which courier ships',
    cheapest: 'Cheapest',
    fastest: 'Fastest',
    noCourier: 'No courier yet',
    preferred: (courier: string) => `Always ${courier}`,
    perZone: 'By region',
    pincode: 'Check a PIN code',
    pincodeValue: 'Delivery dates and couriers',
    demo: 'Demo courier',
    /** Shopify's section headings and each row's quiet line (owner, 1 Dec 2026). */
    shippingHeading: 'Shipping',
    ratesHint: 'Where you ship and what it costs',
    packagesHint: 'Box sizes, for accurate courier rates',
    dispatchHint: 'Where orders go out from, and the daily cut-off',
    splitHint: 'When one order can go out in more than one parcel',
    courierHint: 'The courier each order is booked with',
    datesHeading: 'Delivery dates',
    pincodeHint: 'See the delivery date and couriers for any PIN code',
    documentsHeading: 'Documents',
    documents: 'Printed documents',
    documentsHint: 'Pick list, packing slip and invoice',
    devHeading: 'Development',
    demoHint: 'A pretend courier for testing, never used for real orders',
  },

  approvals: {
    waitingValue: (n: number) => (n === 0 ? 'Nothing waiting' : `${n} waiting`),
    mineValue: (n: number) => (n === 0 ? 'None in 30 days' : `${n} in 30 days`),
    /** Shopify-style section heading and each row's quiet line (owner, 1 Dec 2026). */
    heading: 'Changes that need a second person',
    waitingHint: 'Changes other members asked for, waiting for you',
    mineHint: 'Changes you asked for in the last 30 days',
  },
} as const
