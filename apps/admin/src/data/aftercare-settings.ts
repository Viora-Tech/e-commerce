import { siteConfig } from '@commerce/config/site'
import type { ExchangeSendWhen, WarrantyUnit } from '@commerce/core/returns'

/** Settings → Returns: the Exchanges and Warranty claims cards. */
export const aftercareSettingsContent = {
  days: 'days',
  exchange: {
    title: 'Exchanges',
    on: 'Let customers ask for an exchange',
    onHint: 'They pick the new item on their order page instead of getting their money back.',
    window: 'How many days after delivery can they ask?',
    free: 'Free exchanges per order',
    fee: 'Fee after that (₹)',
    feeHint: '0 means always free.',
    feeNote:
      'The fee is not paid online yet: you take it yourself and mark it as paid on the exchange.',
    when: 'When do you send the new item?',
    whenOptions: {
      arrives: { label: 'After the old one arrives', hint: 'You check it first' },
      picked_up: { label: 'After the courier picks it up', hint: 'A few days faster' },
      straight_away: { label: 'Straight away', hint: 'Fastest, most risk' },
    } satisfies Record<ExchangeSendWhen, { label: string; hint: string }>,
    whenHint: 'If you send it early, you may not get the old item back.',
    hold: 'Hold the new item in stock for',
    holdHint: 'Nobody else can buy it while it is held. After that it goes back on sale.',
  },
  warranty: {
    title: 'Warranty claims',
    on: 'Let customers make a warranty claim',
    onHint: 'For items that stop working after the return days are over.',
    length: 'Usual warranty length',
    lengthHint: 'Counted from the day the order is delivered.',
    units: { days: 'days', months: 'months', years: 'years' } satisfies Record<
      WarrantyUnit,
      string
    >,
    unitLabel: 'Days, months or years',
    byItem: 'Warranty length by product or brand',
    byItemHint: 'Use this when some items have a longer or shorter warranty',
    rules: (n: number) => (n === 1 ? '1 rule' : `${n} rules`),
    serial: 'Ask for a serial number',
    serialHint: 'The customer types it on the claim form.',
    proof: 'What proof do you ask for?',
    proofOptions: {
      photos: 'Photos',
      video: 'A short video of the problem',
      invoice: `Invoice, when the order is not in ${siteConfig.brand.name}`,
    },
  },
} as const

/** Settings → Returns → Warranty length. */
export const warrantyLengthContent = {
  title: 'Warranty length',
  back: 'Returns',
  subtitle: (usual: string) => `Items not on this list get your usual warranty: ${usual}.`,
  add: 'Add warranty',
  columns: { applies: 'Applies to', type: 'Type', warranty: 'Warranty', serial: 'Serial number' },
  types: { brand: 'Brand', product: 'Product' },
  noWarranty: 'No warranty',
  asked: 'Asked',
  notAsked: 'Not asked',
  gone: 'Deleted product',
  both: "If an item matches both a product and its brand, the product's warranty is used.",
  empty: 'No warranty lengths yet',
  emptyBody: 'Add one when a brand or a product has a longer or shorter warranty than usual.',
  edit: 'Edit',
  remove: 'Remove',
  removeTitle: (name: string) => `Remove the warranty length of ${name}?`,
  removeBody: 'These items get your usual warranty again.',
  removed: 'Removed.',
  failed: 'That did not work. Please try again.',
  dialog: {
    add: 'Add warranty length',
    edit: 'Edit warranty length',
    kinds: {
      brand: { label: 'Brand', hint: 'Every product of one brand' },
      product: { label: 'Product', hint: 'One product, all its sizes' },
    },
    kindLabel: 'Applies to',
    brand: 'Brand',
    pickBrand: 'Choose a brand',
    noBrands: 'Your products have no brand yet. Add one under Vendor on a product.',
    product: 'Product',
    browse: 'Choose',
    nothing: 'No product chosen.',
    removeProduct: (name: string) => `Remove ${name}`,
    pickTitle: 'Choose a product',
    length: 'Warranty',
    unit: 'Days, months or years',
    hint: 'Counted from the day the order is delivered. Choose "No warranty" in the list to turn claims off.',
    serial: 'Ask for a serial number',
    save: 'Save',
    saved: 'Warranty length saved.',
  },
} as const
