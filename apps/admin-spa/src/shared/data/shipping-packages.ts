/** Settings › Shipping & delivery › Packages: the list, the Add/Edit popup and the delete popup. */
export const shippingPackagesContent = {
  title: 'Packages',
  intro: 'The boxes, envelopes and soft packages you pack orders in.',
  back: 'Shipping & delivery',
  add: 'Add package',
  resource: { singular: 'package', plural: 'packages' },
  loadFailed: 'Could not load your packages',
  columns: {
    name: 'Package',
    size: 'Size',
    weight: 'Packing weight',
    cost: 'Cost',
    usedBy: 'Used by',
  },
  kinds: { box: 'Box', envelope: 'Envelope', soft_package: 'Soft package' },
  main: 'Main',
  size: (length: number, width: number, height: number) => `${length} × ${width} × ${height} cm`,
  grams: (amount: string) => `${amount} g`,
  noCost: 'Not set',
  /** On a phone the cost sits in one line with the size: "21 × 13 × 9 cm · 100 g · no cost". */
  noCostShort: 'no cost',
  products: (n: number) => (n === 1 ? '1 product' : `${n} products`),
  mainAlso: '+ any with no package',
  menu: {
    edit: 'Edit',
    makeMain: 'Make main',
    duplicate: 'Duplicate',
    remove: 'Delete',
  },
  full: {
    title: (limit: number) => `All ${limit} packages are used`,
    body: 'Delete one you no longer need to add another.',
  },
  empty: {
    title: 'No packages yet',
    body: 'Add the box you use most, so couriers get the right size.',
  },
  noResults: {
    title: (query: string) => `No package matches “${query}”`,
    body: 'Check the spelling, or search by name, type or size, like “64 × 64”.',
    clear: 'Clear search',
  },
  form: {
    editTitle: 'Edit package',
    addTitle: 'Add package',
    save: 'Save',
    type: 'Type',
    name: 'Name',
    namePlaceholder: 'Small box',
    length: 'Length (cm)',
    width: 'Width (cm)',
    height: 'Height (cm)',
    weight: 'Packing weight (g)',
    weightHelp: 'Empty box, wrap and invoice',
    cost: 'Cost (₹)',
    costHelp: 'For order profit. Optional.',
    useAsMain: 'Use as main',
    useAsMainHelp: 'Used when you book a courier and for products with no package.',
    isMain: 'This is your main package. To change it, make another one main.',
    firstIsMain: 'Your first package is your main one.',
  },
  bySize: {
    badge: 'By size',
    label: 'Counts as at least',
    unknown: 'Fill in the size to see this.',
    sum: (length: number, width: number, height: number) =>
      `${length} × ${width} × ${height} ÷ 5. Couriers charge for this or the real weight, whichever is bigger.`,
  },
  errors: {
    name: 'Enter a name.',
    size: 'Use 1 to 200.',
    weight: 'Use 1 to 50,000, no decimals.',
    cost: 'Use ₹0 to ₹10,000, or leave it empty.',
  },
  remove: {
    title: (name: string) => `Delete ${name}?`,
    unused: 'No product uses this package.',
    toMain: (products: string, n: number, name: string) =>
      n === 1
        ? `${products} uses this package. It will ship in your main package, ${name}, until you pick another one for it.`
        : `${products} use this package. They will ship in your main package, ${name}, until you pick another one for them.`,
    toOther: (products: string, n: number, name: string) =>
      n === 1
        ? `${products} uses this package. It will ship in ${name}, until you pick another one for it.`
        : `${products} use this package. They will ship in ${name}, until you pick another one for them.`,
    moveTo: 'Move to',
    mainOption: (name: string) => `${name} (main)`,
    now: 'Now',
    after: 'After',
    tooLittleMain:
      'Checkout can charge too little for delivery on these products, because the main package is smaller.',
    tooLittle: (name: string) =>
      `Checkout can charge too little for delivery on these products, because ${name} is smaller.`,
    confirm: 'Delete package',
  },
  done: {
    added: (name: string) => `${name} added`,
    saved: (name: string) => `${name} saved`,
    madeMain: (name: string) => `${name} is now your main package`,
    removed: (name: string) => `${name} deleted`,
    moved: (name: string, products: string, to: string) =>
      `${name} deleted. ${products} moved to ${to}.`,
    failed: 'That did not save. Try again.',
  },
}
