/** Every string the gift card list, create and product pages show. No em or en dashes. */

/** List views, in Shopify's order (it has Full and Partial too; our API has no such filter yet). */
export const GIFT_CARD_STATES = ['active', 'empty', 'disabled', 'expired'] as const
export type GiftCardStateFilter = (typeof GIFT_CARD_STATES)[number]

/** Denominations a new gift card product starts with, in rupees. */
export const GIFT_CARD_PRODUCT_DEFAULTS = [500, 1000, 2000, 5000] as const
/** The expiry popover's quick picks, in years from today. */
export const GIFT_CARD_EXPIRY_YEARS = [1, 3, 5] as const

export const giftCardsContent = {
  heading: 'Gift cards',
  resource: { singular: 'gift card', plural: 'gift cards' },
  create: 'Create gift card',
  addProduct: 'Add gift card product',
  export: 'Export',
  tabs: {
    all: 'All',
    active: 'Active',
    disabled: 'Disabled',
    expired: 'Expired',
    empty: 'Used up',
  },
  state: {
    active: 'Active',
    disabled: 'Disabled',
    expired: 'Expired',
    empty: 'Used up',
  },
  columns: {
    code: 'Code ending',
    status: 'Status',
    customer: 'Customer',
    recipient: 'Recipient',
    created: 'Created',
    balance: 'Current / Initial',
    expires: 'Expiry date',
    source: 'Source',
  },
  source: {
    manual: 'Issued manually',
    purchase: (n: number | null) => (n ? `Order #${n}` : 'Purchased'),
  },
  filters: {
    source: 'Issue method',
    sourceOptions: { manual: 'Issued manually', purchase: 'Bought at checkout' },
    balance: 'Balance',
    minBalance: 'Min balance',
    maxBalance: 'Max balance',
    issued: 'Date created',
    issuedOptions: { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' },
    expires: 'Expiry date',
    anyDate: 'Any date',
  },
  noCustomer: 'No customer',
  noRecipient: 'No recipient',
  never: 'Never',
  balanceOf: (balance: string, initial: string) => `${balance} / ${initial}`,
  empty: {
    heading: 'No gift cards match',
    body: 'Try another search or view.',
  },
  start: {
    heading: 'Sell gift cards on your store',
    body: 'Add a gift card product shoppers can buy, or make a card yourself and send it straight to a customer.',
  },
  voucherNote:
    'Gift card sales are vouchers: they stay out of GST invoices, and tax is charged on the order that spends the card.',
  bulk: {
    disable: 'Disable selected gift cards',
    resend: 'Send selected gift cards',
  },
} as const

/** The Export dialog on the gift card list. */
export const giftCardExportContent = {
  title: 'Export gift cards',
  scope: 'Export',
  page: 'Current page',
  all: 'All gift cards',
  matching: (n: number) => `${n} gift ${n === 1 ? 'card' : 'cards'} matching your search`,
  format: 'Export as',
  excel: 'CSV for Excel, Numbers or other spreadsheet apps',
  plain: 'Plain CSV file',
  cancel: 'Cancel',
  submit: 'Export gift cards',
  failed: 'Could not export the gift cards',
  file: 'gift-cards',
  headers: [
    'Code ending',
    'Status',
    'Customer',
    'Customer email',
    'Recipient',
    'Recipient email',
    'Created',
    'Expiry date',
    'Balance',
    'Initial value',
    'Source',
  ],
} as const

/** The expiry pill and popover on Create gift card. */
export const giftCardExpiryContent = {
  none: 'No expiry',
  noneButton: "Doesn't expire",
  years: (n: number) => `${n} ${n === 1 ? 'year' : 'years'} from today`,
  datePlaceholder: 'YYYY-MM-DD',
  cancel: 'Cancel',
  done: 'Done',
  help: 'Expiry rules for gift cards differ from country to country',
} as const

export const giftCardIssueContent = {
  heading: 'Create gift card',
  breadcrumb: 'Gift cards',
  details: 'Gift card details',
  code: 'Gift card code',
  codeHelp: 'Custom codes are 8 to 20 letters and digits.',
  value: 'Initial value',
  valueInvalid: 'Enter a value above ₹0',
  expiry: 'Expiry date',
  customer: 'Customer',
  send: 'Email the gift card now',
  preview: 'Preview email',
  unsaved: 'Unsaved gift card',
  discard: 'Discard',
  save: 'Save',
  failed: 'Could not create the gift card',
  reveal: {
    title: 'Gift card created',
    body: 'Copy the code now. For security it is never shown again; after this you will only see the last four characters.',
    copy: 'Copy code',
    copied: 'Code copied',
    sent: (to: string) => `Emailed to ${to}.`,
    notSent: (why: string) => `Not emailed: ${why}`,
    done: 'View gift card',
  },
} as const

/** The sidebar Notes section and its dialog, on Create gift card and the card's page. */
export const giftCardNoteContent = {
  heading: 'Notes',
  edit: 'Edit notes',
  empty: 'No notes',
  title: 'Notes',
  placeholder: 'Only staff see this',
  counter: (n: number, max: number) => `${n}/${max}`,
  cancel: 'Cancel',
  done: 'Done',
  saved: 'Note saved',
  failed: 'Could not save the note',
} as const

/** Create gift card product (Shopify's product page for a gift card). */
export const giftCardProductContent = {
  heading: 'Create gift card product',
  breadcrumb: 'Gift cards',
  title: 'Title',
  defaultName: 'Gift card',
  currency: 'Currency',
  currencyValue: 'Store currency (INR ₹)',
  redemption: 'Spent in',
  redemptionValue: 'Indian rupees',
  currencyNote:
    'Gift cards are sold and spent in your store currency. Each denomination becomes one variant shoppers pick from.',
  denominations: 'Denominations',
  denomination: (n: number) => `Denomination ${n}`,
  remove: (label: string) => `Remove ${label}`,
  add: 'Add denomination',
  afterSave:
    'It saves as a draft. Description, images, collections and the theme template are set on the product page that opens next.',
  unsaved: 'Unsaved product',
  discard: 'Discard',
  save: 'Save',
  created: 'Gift card product created',
  failed: 'Could not create the product',
} as const

/** Settings → Payments → Gift card expiry: the store-wide expiry for cards sold on the store. */
export const giftCardSettingsContent = {
  row: 'Gift card expiration',
  never: 'Never expire',
  after: (n: number, unit: 'months' | 'years') =>
    unit === 'years'
      ? `Expire after ${n} ${n === 1 ? 'year' : 'years'}`
      : `Expire after ${n} months`,
  title: 'Gift card expiration',
  help: 'Applies to gift cards shoppers buy on your store. Cards you make by hand take the date you pick.',
  neverOption: 'Gift cards never expire',
  expireOption: 'Gift cards expire',
  amount: 'Expire after',
  unit: 'Unit',
  units: { months: 'Months', years: 'Years' },
  range: 'Between 12 months and 10 years.',
  cancel: 'Cancel',
  save: 'Save',
  saved: 'Gift card expiry saved',
  failed: 'Could not save the gift card expiry',
} as const

/** The gift card list's selection bar: the confirms before disabling or resending. */
export const giftCardListActionsContent = {
  confirmDisable: {
    title: (n: number) => (n === 1 ? 'Disable this gift card?' : `Disable ${n} gift cards?`),
    body: 'A disabled card cannot be used at checkout. You can enable it again at any time.',
    confirm: 'Disable',
    cancel: 'Keep active',
  },
  confirmResend: {
    title: (n: number) => `Email ${n} gift card${n === 1 ? '' : 's'} again?`,
    body: 'Each code goes again to its recipient, or to the customer when there is none. Cards without an email address are skipped.',
    confirm: 'Send',
    cancel: 'Cancel',
  },
} as const
