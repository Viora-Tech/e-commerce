/** Settings → Checkout. */
export const checkoutSettingsContent = {
  title: 'Checkout',
  subtitle: 'What shoppers fill in when they order, and how your checkout looks.',
  contact: {
    heading: 'Contact details',
    phone: 'Mobile number is always asked for',
    phoneHint: 'Couriers call it on delivery. Shoppers type a 10 digit Indian number; we add +91.',
    email: 'Email address',
    emailChoices: {
      required: { label: 'Required', hint: 'Every order gets an email confirmation and receipt.' },
      optional: {
        label: 'Optional',
        hint: 'Faster checkout. Shoppers without an email get updates on WhatsApp or SMS only.',
      },
    },
  },
  address: {
    heading: 'Address',
    pincodeFirst: 'Ask for the PIN code first',
    pincodeFirstHint: 'City and state fill in from the PIN code. Shoppers can still change them.',
    directoryMissing:
      'PIN code lookup data is not installed on this server yet, so shoppers type city and state themselves for now.',
  },
  gstin: {
    heading: 'Business buyers',
    toggle: 'Let buyers add a GSTIN',
    hint: 'An optional field at checkout. We check the number and print it on their GST invoice so they can claim input tax credit.',
  },
  notes: {
    heading: 'Order notes',
    toggle: 'Let shoppers add a note to their order',
    hint: 'For things like "Please call before delivery". You see it on the order.',
  },
  minimum: {
    heading: 'Minimum order value',
    label: 'Smallest order you accept',
    hint: 'Counted after discounts, before shipping. Leave at 0 for no minimum.',
  },
  cod: {
    heading: 'Cash on delivery rules',
    off: 'Cash on delivery is off. Turn it on in Settings → Payments to set these rules.',
    offLink: 'Open Payments',
    /** Settings → Checkout, since the rules moved to Payments (#97). */
    moved:
      'Cash on delivery fee, largest order and blocked PIN codes are now set with the other ways to pay, in Settings → Payments.',
    saved: 'Cash on delivery rules saved.',
    discard: 'Discard',
    feeHint: 'Added to cash on delivery orders. A shipping rate can set its own.',
    max: 'Largest order for cash on delivery',
    maxHint: 'Bigger orders must be paid online. Counted with shipping. Leave at 0 for no limit.',
    blocked: 'PIN codes without cash on delivery',
    blockedHint: 'Paste PIN codes, one per line or separated by commas, or upload a CSV file.',
    upload: 'Upload CSV',
    blockedCount: (n: number) => (n === 1 ? '1 PIN code blocked' : `${n} PIN codes blocked`),
    invalid: (list: string) => `These are not PIN codes and were left out: ${list}`,
    tooMany: (max: number) => `You can block up to ${max} PIN codes.`,
    whatsapp: 'Confirm cash on delivery orders on WhatsApp',
    whatsappHint:
      'Coming soon: we will ask the shopper to confirm on WhatsApp before you ship. Turning this on now saves your choice.',
  },
  rupees: '₹',
  save: 'Save',
  saved: 'Checkout settings saved.',
  failed: 'Could not save. Please try again.',
} as const

/**
 * Settings → Checkout → Recommended way to pay: which way to pay wears the Recommended badge at
 * checkout. Options are the ways to pay switched on in Settings → Payments.
 */
export const checkoutRecommendedContent = {
  title: 'Recommended way to pay',
  hint: 'Shows a Recommended badge on it at checkout. If it is not available for an order, for example cash on delivery to a blocked PIN code, no badge shows.',
  automatic: 'Automatic (first way to pay)',
  none: 'None',
  /** Provider ids as Settings → Payments names them; an unknown one shows its id. */
  methods: {
    cod: 'Cash on delivery',
    manual: 'UPI ID or bank transfer',
    decentro: 'UPI (Decentro)',
    snapmint: 'Snapmint (EMI without a credit card)',
    velocity: 'Velocity (pay later in easy parts)',
    razorpay: 'Razorpay (UPI, cards, netbanking, wallets)',
    cashfree: 'Cashfree (UPI, cards, netbanking, wallets)',
  } as Record<string, string>,
  /** A saved choice that Settings → Payments has since switched off. */
  off: (name: string) => `${name} (switched off)`,
} as const

/** Settings → Checkout tabs and the Branding tab (logo, colours, type, live preview). */
export const checkoutBrandingContent = {
  tabs: {
    form: { id: 'form', label: 'Checkout form' },
    branding: { id: 'branding', label: 'Branding' },
  },
  /** The row list Settings → Checkout opens on (#147): each row's name and current value. */
  rows: {
    back: 'Checkout',
    contact: 'Contact details',
    emailRequired: 'Email required',
    emailOptional: 'Email optional',
    address: 'Address',
    pincodeFirst: 'PIN code first',
    standard: 'Standard order',
    minimum: 'Minimum order value',
    noMinimum: 'No minimum',
    cod: 'Cash on delivery',
    codOff: 'Off',
    codOn: 'On',
    branding: 'Branding',
    brandingValue: 'Logo, colours and type',
    /** Order processing: one switch in its row (on by default). */
    archiveCancelled: "Archive orders automatically when they're cancelled",
    archiveCancelledHint:
      'Cancelled and unpaid orders move to the Archived tab. You can still search for them and unarchive them.',
  },
  intro:
    'Your checkout is locked, like Shopify’s: themes never change it, so it always works. Make it look like your brand here.',
  look: {
    heading: 'Look',
    description: 'Shoppers see these on the checkout, payment and thank-you pages.',
    logo: 'Logo',
    logoHint: 'Shown at the top left of every checkout page. Without one we use your theme’s logo.',
    pickLogo: 'Choose logo',
    remove: 'Remove',
    logoDialog: 'Choose a checkout logo',
    noImages: 'Upload an image first.',
    accent: 'Accent colour',
    accentHint: 'The step tracker, focus rings and the option a shopper picks.',
    button: 'Pay button colour',
    buttonHint: 'The text on it turns white or black, whichever is easier to read.',
    font: 'Font',
    corners: 'Corners',
    cornerChoices: { sharp: 'Sharp', soft: 'Soft', round: 'Round' },
  },
  summary: {
    heading: 'Order summary background',
    description:
      'The order summary card on the right on a computer, the bar under the header on a phone.',
    kind: 'Background',
    kindChoices: { solid: 'Colour', image: 'Image' },
    colour: 'Colour',
    imageHint: 'A soft wash of the colour sits over the image, so the text stays easy to read.',
    pickImage: 'Choose image',
    imageDialog: 'Choose a background image',
  },
  shown: {
    heading: 'Shown at checkout',
    gstin: 'Company name and GSTIN',
    gstinHint:
      'An optional field for business buyers. We check the GSTIN and print it on their GST invoice.',
    notes: 'Order notes',
    notesHint: 'Shoppers can add a note, like “Please call before delivery”.',
    trust: 'Trust line',
    trustHint:
      '“Secure checkout” and your ways to pay under the Pay button, and a secure-payment note under the order summary.',
  },
  preview: {
    heading: 'Preview',
    description: 'Changes as you edit. Save to put it live.',
    desktop: 'Computer',
    phone: 'Phone',
    label: 'Checkout preview',
    express: 'Express checkout',
    expressApps: ['GPay', 'PhonePe', 'Paytm'],
    sections: ['Contact', 'Delivery', 'Shipping', 'Payment'],
    signIn: 'Sign in',
    mobile: 'Mobile number',
    email: 'Email for the receipt',
    pincode: 'PIN code',
    place: 'Gurugram, Haryana · by Thu, 29 Oct',
    name: 'Full name',
    address: 'House number, street, area',
    shipTo: 'To 122001',
    rates: [
      { name: 'Standard', eta: 'Thu, 29 Oct to Sun, 1 Nov', price: '₹49' },
      { name: 'Express', eta: 'Tomorrow, Tue, 27 Oct', price: '₹129' },
    ],
    paymentNote: 'Encrypted and secure',
    upi: 'UPI',
    upiHint: 'Google Pay, PhonePe, Paytm or any UPI app',
    online: 'Razorpay',
    onlineHint: 'UPI · Cards · Netbanking',
    cod: 'Cash on delivery',
    codHint: 'Pay in cash when your order arrives',
    note: 'Order note (optional)',
    notePlaceholder: 'For example, please call before delivery',
    pay: 'Pay ₹7,548',
    footnote: 'Secured by Razorpay',
    deliversTo: 'Delivers to 122001 by Thu, 29 Oct',
    summary: 'Order summary',
    itemCount: '2 items',
    items: [
      { title: 'Wireless mouse', variant: 'Black', price: '₹4,999' },
      { title: 'Desk mat', variant: 'Large', price: '₹2,500' },
    ],
    subtotal: 'Subtotal',
    subtotalValue: '₹7,499',
    shipping: 'Shipping · Standard',
    shippingValue: '₹49',
    totalLabel: 'Total',
    total: '₹7,548',
    showSummary: 'Show order summary',
  },
} as const

/**
 * Settings → Checkout's first screen, laid out like Shopify's Checkout settings (owner, 1 Dec
 * 2026): one titled section per topic, each over its own card.
 */
export const checkoutPageContent = {
  style: {
    heading: 'Checkout style',
    description: 'How your checkout looks. Themes never change it, so it always works.',
    name: (store: string) => (store ? `${store} checkout` : 'Your checkout'),
    active: 'Active',
    value: 'Logo, colours, type and order notes',
    edit: 'Edit',
  },
  contact: {
    heading: 'Customer contact method',
    description:
      'Shoppers get order and shipping updates on the mobile number and email they enter at checkout.',
    mobile: 'Mobile number',
    mobileHint: 'Always asked for. Couriers call it on delivery; we add +91.',
  },
  info: {
    heading: 'Customer information',
    name: 'Full name',
    nameOptions: { full: 'Full name in one field', split: 'Require first and last name' },
    company: 'Company name',
    line2: 'Address line 2 (landmark, apartment)',
    requirement: { hidden: "Don't include", optional: 'Optional', required: 'Required' },
  },
  processing: {
    heading: 'Order processing',
    description: 'What happens to an order after checkout.',
  },
  abandoned: {
    heading: 'Abandoned checkouts',
    description: "Shoppers who started checking out but didn't place the order.",
    body: 'See each abandoned checkout and send the shopper a reminder with a link back to their cart.',
    action: 'View abandoned checkouts',
  },
  language: {
    heading: 'Checkout language',
    languages: 'English and Hindi',
    edit: 'Edit checkout content',
  },
  advanced: {
    heading: 'Advanced preferences',
    address: 'Address collection',
    cartLimit: 'Add-to-cart limit',
    cartLimitHint: 'The most units of one product a shopper can buy in one order.',
    on: 'On',
    off: 'Off',
  },
  rules: {
    heading: 'Checkout rules',
    description:
      'What an order needs before it can be placed, and how the ways to pay are shown at checkout.',
    minimumHint: 'The smallest order you accept, after discounts and before shipping.',
    codHint: 'Fee, largest order and blocked PIN codes. Set in Settings, Payments.',
  },
} as const

/**
 * Settings → Checkout → Customize: the full-screen checkout editor (Shopify's checkout editor),
 * over the real storefront checkout. Translated in `data/hi/checkout-settings.ts`.
 */
export const checkoutEditorContent = {
  title: 'Customize checkout',
  exit: 'Exit',
  /** Opened from the theme editor's page picker: the way back there. */
  backToTheme: 'Back to theme editor',
  sectionsTab: 'Sections',
  settingsTab: 'Settings',
  page: 'Page',
  pages: {
    checkout: 'Checkout',
    thankYou: 'Thank you',
    soon: 'Soon',
  },
  desktop: 'Desktop',
  mobile: 'Mobile',
  save: 'Save',
  saved: 'Checkout saved',
  failed: 'Could not save. Try again.',
  discard: 'Discard',
  unsaved: 'Unsaved changes',
  loading: 'Loading your checkout…',
  frame: 'Checkout preview',
  previewNote: 'A sample order from your products. Nothing you do here places an order.',
  sections: {
    heading: 'Checkout',
    header: 'Header',
    logo: 'Logo',
    main: 'Main',
    contact: 'Contact',
    delivery: 'Delivery',
    shipping: 'Shipping method',
    payment: 'Payment',
    payNow: 'Pay now',
    summary: 'Order summary',
    items: 'Items in cart',
    total: 'Total',
    footer: 'Footer',
    policies: 'Policies',
    fieldsHint: 'Fields, wording and rules are in Checkout settings.',
    openSettings: 'Open checkout settings',
  },
  /** Where each section's look is set: the Settings panel card it opens. */
  customizeCta: 'Customize',
} as const
