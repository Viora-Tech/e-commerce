import { siteConfig } from '@commerce/config/site'
import { productVariantsContent } from './product-form-variants'
/** Every string the product form shows. Change copy here, never in a component. */
export const productFormContent = {
  newTitle: 'Add new product',
  editTitle: 'Edit product',
  searchPlaceholder: 'Search product for add',
  publish: 'Publish product',
  saveChanges: 'Save changes',
  saveDraft: 'Save to draft',
  addAnother: 'Start another product',
  moreActions: 'More actions',
  /** Header line: "4 variants · 33 available · 5 held by orders · Mousepad by Waimers". */
  summary: {
    noOptions: 'No options',
    variants: (n: number) => `${n} ${n === 1 ? 'variant' : 'variants'}`,
    /** Free to sell, as in the products list; below zero while pre-orders wait for stock. */
    available: (n: string) => `${n} available`,
    /** Units unpaid or unshipped orders hold; already taken off the available count. */
    held: (n: number) => `${n} held by orders`,
    typeBy: (type: string | null, vendor: string | null) =>
      type && vendor ? `${type} by ${vendor}` : (type ?? vendor),
  },
  /** Figma "On this page" card beside the editor. */
  checklist: {
    heading: 'On this page',
    toFix: (n: number) => `${n} to fix`,
    photos: (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`,
    noPhotos: 'No photos',
    fix: 'Fix',
    noHsCode: 'No HS code',
    noWeight: 'No weight',
    auto: 'Auto',
    custom: 'Custom',
    preorderOn: 'Pre-order on',
  },
  basics: 'Basic details',
  backLabel: 'Products',
  preview: 'Preview',
  /** More actions (Figma 628:126366): the live product page, for active products. */
  viewOnStore: 'View on store',
  saveBar: { message: 'Unsaved changes', save: 'Save', discard: 'Discard' },
  toasts: {
    saved: 'Product saved',
    created: 'Product created',
    deleted: 'Product deleted',
    archived: 'Product archived: it has orders, so it was kept for history',
    failed: 'Save failed',
  },
  errors: {
    title: 'Add a title',
    variantsBanner: 'Fix the variants before saving',
    required: 'Required',
    /** Inline validation from `formErrors` in components/products/form-state.ts. */
    optionNeedsValue: (option: string) => `Add at least one value to ${option}`,
    newOption: 'the new option',
    priceInvalid: (variant: string) =>
      `Enter the price for ${variant} as a number, or leave it blank`,
    /** Toast when Save stops on a field, wherever on the page the button was. */
    fixBeforeSave: 'Fix the highlighted fields, then save again',
    depositMissing: 'Enter a deposit amount',
    /** A variant's own pre-order limit that is not a whole number of at least 1. */
    variantLimitInvalid: (variant: string) =>
      `Enter the pre-order limit for ${variant} as a whole number of 1 or more, or leave it blank`,
    depositTooHigh: 'The deposit must be less than the price',
    depositPercent: 'Enter a percentage between 1 and 99',
    /** The server turned the save down; `field` is the plain-words name from `fields`. */
    invalidField: (field: string, reason: string) => `${field}: ${reason}`,
    tooLong: (max: number) => `too long, keep it to ${max} characters or fewer`,
    fieldFallback: 'One of the fields',
    /** Keyed by the first segment of the API field path. */
    fields: {
      title: 'Title',
      handle: 'URL handle',
      description: 'Description',
      vendor: 'Vendor',
      categoryId: 'Category',
      productType: 'Product type',
      tags: 'Tags',
      seoTitle: 'Search engine title',
      seoDescription: 'Search engine description',
      templateSuffix: 'Theme template',
      options: 'Options',
      variants: 'Variants',
      mediaIds: 'Media',
      preorderButtonLabel: 'Pre-order button label',
      preorderDepositPaise: 'Pre-order deposit',
      preorderDepositPercent: 'Pre-order deposit percentage',
    } as Record<string, string>,
  },
  /** Aria label for the money prefix so screen readers read the currency. */
  currency: 'Rupees',
  tabs: {
    label: 'Product sections',
    errorBadge: 'Needs attention',
    labels: {
      overview: 'Overview',
      price: 'Price & stock',
      variants: 'Variants',
      shipping: 'Shipping',
      seo: 'Search',
      more: 'More',
    },
    descriptions: {
      overview: 'Photos, title, description and custom fields',
      price:
        'Price, cost, SKU and how many you have. Add options to sell sizes or colours. Pre-order and stock history are here too.',
      variants:
        'Options like size and colour, each with its own price and stock, plus pre-order and stock history',
      shipping: 'Weight, package and tax codes, used for courier rates and GST invoices',
      seo: 'How this product looks on Google and when shared, its web address and keywords',
      more: 'Sections your installed apps add to this product, like reviews and restock requests',
    },
  },
  more: {
    heading: 'More settings',
    help: 'Pre-order and launch, custom data, theme template and stock history.',
  },
  details: {
    title: 'Title',
    titlePlaceholder: 'Short sleeve t-shirt',
    description: 'Description',
    descriptionPlaceholder: 'Tell shoppers what makes it worth buying.',
  },
  media: {
    heading: 'Media',
    label: 'Product image',
    browse: 'Browse',
    replace: 'Replace',
    add: 'Add image',
    remove: (name: string) => `Remove ${name}`,
    coverAlt: 'Cover image',
    empty: 'Drop an image here or browse for one.',
    main: 'Main image',
    reorderHint: 'Drag to reorder. The first image is the one shoppers see first.',
    editAlt: (name: string) => `Edit alt text for ${name}`,
    uploading: (percent: number) => `Uploading ${percent}%`,
    retry: 'Retry',
    dismiss: 'Dismiss',
    dropToUpload: 'Drop to upload',
    /** The image file did not load (missing, still processing, or a format browsers can't draw). */
    cantShow: "Can't show this file",
    sort: {
      instructions:
        'Press space to pick up an image, arrow keys to move it, space again to drop it. The first image is the main image.',
      handle: (name: string) => `Move ${name}`,
      picked: (name: string) => `Picked up ${name}`,
      moved: (name: string, position: number, total: number) =>
        `${name} moved to position ${position} of ${total}`,
      dropped: (name: string, position: number, total: number) =>
        position === 1
          ? `${name} is now the main image`
          : `${name} dropped at position ${position} of ${total}`,
      cancelled: (name: string) => `Move of ${name} cancelled`,
    },
  },
  categories: {
    heading: 'Organisation',
    category: 'Category',
    categoryPlaceholder: 'Search categories, e.g. "Shirts"',
    categorySearchHint: 'Start typing to search',
    categoryNoResults: 'No matching category',
    categoryLoading: 'Loading categories…',
    categoryClear: 'Clear category',
    categoryFailed: 'Could not load categories. Click the field to try again.',
    categoryHelp:
      'From Shopify’s open standard product taxonomy. Optional, but helps search and marketplaces.',
    type: 'Product type',
    typePlaceholder: 'Select a category',
    // "Product tag" over a row of colour swatches read as one field (audit #57).
    tag: 'Tags',
    colour: 'Colours',
    colourHelp: 'From this product’s Colour option.',
  },
  pricing: {
    heading: 'Pricing',
    price: 'Product price',
    currency: 'INR',
    // One name for it: the variants table already says MRP, as Indian merchants do (audit #55).
    mrp: 'MRP',
    mrpOptional: '(optional)',
    /** Under the price field: a blank price is allowed (#913). */
    priceHelp:
      'Leave it blank to list the product before the price is confirmed. Shoppers see "Price coming soon" and cannot buy it yet.',
    /** Trailing figure in the compare-at field, the frame's "Sale=" slot. */
    saving: (amount: string) => `Save ${amount}`,
    mrpBelowPrice: 'Keep it above the product price so the saving reads right.',
    cost: 'Cost per item',
    costHelp: 'Shoppers never see this.',
    margin: (pct: string, profit: string) => `Margin ${pct}, profit ${profit}`,
    taxable: 'Charge tax on this product',
    taxableHelp: 'GST is added or extracted on the order.',
    gstBreakdown: (incl: string, excl: string, gst: string, rate: number) =>
      `Price incl. GST ${incl} · excl. GST ${excl} (GST ${gst} at ${rate}%)`,
    noGst: (price: string) => `No GST charged: the customer pays ${price}`,
    taxIncluded: 'Tax included',
    taxIncludedYes: 'Yes',
    taxIncludedNo: 'No',
    taxIncludedHelp:
      'Yes means the price already carries GST and the split is extracted on the order.',
    expiration: 'Sale dates',
    expirationStart: 'Start',
    expirationEnd: 'End',
    expirationHelp:
      'When the MRP shows struck out next to your price. Leave empty to show it always.',
  },
  inventory: {
    heading: 'Inventory',
    stockQuantity: 'Stock quantity',
    stockStatus: 'Stock status',
    unlimited: 'Unlimited',
    unlimitedValue: 'Unlimited',
    unlimitedHelp: 'Stock is never counted down for this product.',
    featured: 'Highlight this product in a featured section.',
    /** Keyed by `StockState` (`@commerce/core/catalog`). */
    stockStates: {
      unlimited: 'Unlimited',
      in_stock: 'In stock',
      low: 'Low stock',
      out: 'Out of stock',
    },
    sku: 'SKU (Stock Keeping Unit)',
    skuGenerate: 'Generate',
    skuGenerateHelp: 'Builds a SKU from the product handle and option values.',
    barcode: 'Barcode (ISBN, UPC, GTIN)',
    track: 'Track quantity',
    available: 'Available',
    /** Under Available while orders hold units: why it is lower than the shelf. */
    heldLine: (onHand: string, held: string) => `On hand ${onHand} · ${held} held by orders`,
    reason: 'Reason for change',
    weight: 'Weight (grams)',
    weightHelp: 'Used for courier rates. Empty means the store default.',
    reasons: [
      { label: 'Correction', value: 'correction' },
      { label: 'Stock received', value: 'received' },
      { label: 'Damaged', value: 'damaged' },
      { label: 'Returned', value: 'returned' },
      { label: 'Sold offline', value: 'sold' },
      { label: 'Other', value: 'other' },
    ],
  },
  variants: productVariantsContent,
  /** Search and "Group by" above the variants table (#54). */
  variantGroups: {
    search: 'Search variants or SKU',
    /** The icon button that opens the search field. */
    openSearch: 'Search and filter variants',
    closeSearch: 'Close search',
    groupBy: 'Group by',
    noGrouping: 'None',
    noPrice: 'No price yet',
    blank: '(blank)',
    selectGroup: (value: string) => `Select all ${value} variants`,
    variants: (n: number) => `${n} variant${n === 1 ? '' : 's'}`,
    stock: (n: number) => `${n} available`,
    /** The group row's price box sets every variant of the group. */
    groupPrice: (value: string) => `Price for all ${value} variants`,
    expand: (value: string) => `Show ${value} variants`,
    collapse: (value: string) => `Hide ${value} variants`,
  },
  status: {
    heading: 'Status',
    label: 'Status',
    options: [
      { label: 'Active', value: 'active' },
      { label: 'Draft', value: 'draft' },
      { label: 'Archived', value: 'archived' },
    ],
    help: {
      active: 'Visible on the storefront.',
      draft: 'Hidden until you publish it.',
      archived: 'Hidden and kept for order history.',
    },
  },
  organisation: {
    heading: 'Product organisation',
    type: 'Product type',
    vendor: 'Vendor',
    vendorPlaceholder: 'Pick a supplier or type a name',
    vendorSuppliers: 'Suppliers',
    vendorUsed: 'Used on other products',
    tags: 'Tags',
    tagsPlaceholder: 'Add a tag and press Enter',
    removeTag: (tag: string) => `Remove ${tag}`,
  },
  shipping: {
    heading: 'Shipping',
    weight: 'Weight',
    weightUnit: 'Weight unit',
    weightUnits: { g: 'g', kg: 'kg', lb: 'lb', oz: 'oz' },
    weightHelp: 'Used for courier rates. Empty means the store default.',
    /** Typed in the wrong unit (the field starts on kg): a 1 kg pad saved as 1,000 kg, owner 14 Nov. */
    weightTooHeavy: (kg: string) =>
      `That is ${kg} kg, more than any parcel should weigh. Check the unit: for grams, pick g.`,
    hsCode: 'HS (harmonised system) code',
    hsCodeHelp: 'Used on customs forms and printed on GST invoices.',
    gstRate: 'GST rate (%)',
    gstRateHelp: 'Leave blank to use the store rate from Settings, GST & invoices.',
    /** With options: one HSN for every variant (#63). */
    hsCodeAllHelp: 'Applies to every variant. Used on customs forms and printed on GST invoices.',
    taxPerVariant: 'Different per variant',
    taxPerVariantOffHelp:
      'Turn on only when variants are classed differently. Saving with it off uses these values for every variant.',
    taxPerVariantOnHelp:
      "Set a variant's own HSN code or GST rate on its page: open it under Variants. A variant left blank uses the values above.",
    country: 'Country of origin',
    countryHelp: 'Where the product was made or assembled.',
    countryPlaceholder: 'Select a country',
    package: 'Package',
    packageHelp:
      'The box this product ships in. Shipment booking uses it instead of the store default box.',
    packageManage: 'Add or edit named boxes in Settings, Shipping & delivery.',
    packageAllVariants:
      'Applies to every variant of this product, unless a variant picks its own box on its page (open it under Variants).',
    /** With options, weight and customs move onto each variant's page. */
    perVariant:
      'Weight and country of origin are set on each variant. Open a variant under Variants to edit them.',
    packageStoreDefault: "Use the store's default box",
    packageCustom: 'Custom size',
    packageOption: (name: string, l: number, w: number, h: number) =>
      `${name} (${l} × ${w} × ${h} cm)`,
    packageIncomplete: 'Enter the length, width and height, or pick a named box.',
    packageLength: 'Length (cm)',
    packageWidth: 'Width (cm)',
    packageHeight: 'Height (cm)',
    packageVolumetric: (kg: number) => `Volumetric weight ${kg} kg (L × W × H ÷ 5000)`,
    packageActual: (kg: number) => `actual ${kg} kg`,
    packageBillingHint: (kg: number) => `couriers bill the higher, ${kg} kg`,
  },
  preorder: {
    heading: 'Pre-order & launch',
    enable: 'Allow pre-orders on this product',
    enableHelp: 'Purchasable beyond stock, up to the limit below, while pre-order is on.',
    shipDate: 'Expected ship date',
    shipsInDays: 'Or, ships in (days)',
    shipsInDaysHelp: 'Used when no expected ship date is set.',
    limit: 'Pre-order quantity limit',
    limitHelp:
      "Counted per variant: each variant can take this many pre-orders. A variant's own limit (Variants, Edit) wins. Leave blank for no limit.",
    buttonLabel: 'Pre-order button label',
    note: 'Pre-order note',
    noteHelp:
      'Shown under the button, in the cart, at checkout and on the order email. {ship_date} becomes the expected ship date (30 November 2026), {ship_month} the month (November 2026). Leave blank to use the store default from Settings, Payments.',
    notePlaceholder: 'This product is on pre-order and will arrive around the end of {ship_month}.',
    paymentMode: 'Payment',
    paymentModeFull: 'Charge in full',
    paymentModeFixed: 'Fixed deposit (₹)',
    paymentModePercentage: 'Percentage deposit (%)',
    depositAmount: 'Deposit amount',
    depositPercent: 'Deposit percent',
    hideUntilLaunch: 'Hide from collections until launch',
    launchHeading: 'Launch countdown',
    launchAt: 'Launches at',
    launchAtHelp: 'Store time (Asia/Kolkata). Leave blank to sell right away.',
    campaign: 'Pre-order campaign',
    campaignNone: 'None: use this product’s own settings',
    campaignHelp:
      'A campaign sets the ship date, limit, button and payment for all its products. Manage campaigns in Products, Pre-orders.',
    campaignPaused: (name: string) => `${name} (paused)`,
    campaignLoading: 'Loading campaigns…',
    manageCampaigns: 'Manage campaigns',
    ownHeading: 'Keep this product’s own',
    ownHelp: 'Ticked settings use the values below instead of the campaign’s.',
    own: {
      shipping: 'Ship date',
      limit: 'Limit',
      button: 'Button label',
      payment: 'Payment',
      note: 'Note',
    },
  },
  /** Shopify's "Sales" card on the product page (#56): net sales, a 90-day line, units, buyers. */
  sales: {
    heading: 'Sales',
    /** Units and buyers come formatted. */
    summary: (units: string, unitCount: number, buyers: string, buyerCount: number, days: number) =>
      `${units} unit${unitCount === 1 ? '' : 's'} · ${buyers} buyer${buyerCount === 1 ? '' : 's'} · last ${days} days`,
    chart: (days: number) => `Net sales per day, last ${days} days`,
    empty: 'No recent sales of this product',
    emptyNote: 'Test, draft and cancelled orders are left out.',
    viewDetails: 'View details',
    viewOrders: (n: number) => `View ${n} order${n === 1 ? '' : 's'}`,
  },
  history: {
    heading: 'Stock history',
    empty: 'No stock movements yet. Changes you make to quantities show up here.',
    columns: { when: 'When', variant: 'Variant', change: 'Change', reason: 'Reason' },
    failed: 'Could not load stock history',
    /** Who made a change; system rows (orders, imports) have no member (audit #139). */
    by: (name: string) => `by ${name}`,
    bySystem: `by ${siteConfig.brand.name}`,
  },
  duplicate: {
    action: 'Duplicate',
    toast: 'Product duplicated',
    failed: 'Could not duplicate',
    /** The "What to copy" dialog (audit #136). */
    title: 'Duplicate product',
    body: 'The copy starts as a draft with the same text, prices and variants. SKUs and barcodes are left blank.',
    photos: 'Photos',
    photosHelp: 'The same photos, in the same order.',
    stock: 'Stock on hand',
    stockHelp: 'Off: the copy starts at 0, so nothing is sold twice.',
    submit: 'Duplicate',
  },
  unsaved: 'Leave without saving? Your changes will be lost.',
  variantBulk: {
    selected: (n: number) => `${n} variant${n === 1 ? '' : 's'} selected`,
    price: 'Set price',
    mrp: 'Set MRP',
    quantity: 'Set available',
    sku: 'SKU prefix',
    skuHelp: 'A prefix gives each selected variant PREFIX-VALUE SKUs.',
    apply: 'Apply',
    clear: 'Clear selection',
    image: 'Image',
    noImage: 'No image',
    selectAll: 'Select all variants',
    selectOne: (title: string) => `Select ${title}`,
    appliesTo: (n: number) => `Sets it on ${n} variant${n === 1 ? '' : 's'}.`,
    generateSkus: 'Generate SKUs',
    delete: (n: number) => `Delete ${n}`,
    deleteTitle: (n: number) => `Delete ${n} variant${n === 1 ? '' : 's'}?`,
    deleteBody: (names: string) =>
      `${names}. They leave the store when you press Save. Past orders keep these items, and you can add the variants again later.`,
    deleteConfirm: (n: number) => `Delete ${n} variant${n === 1 ? '' : 's'}`,
    deleteKeep: 'Cancel',
    deleteAll:
      'A product needs at least one variant. Leave one unticked, or delete the product instead.',
  },
  variantImages: {
    title: (label: string) => `Images: ${label}`,
    description:
      'Choose the photos shoppers see when they pick this variant. The first one is its main image.',
    chosen: "This variant's images",
    chosenEmpty: 'No images yet. Pick product photos below, or upload new ones.',
    productPhotos: 'Product photos',
    productPhotosEmpty: 'This product has no photos yet. Upload some to use them here.',
    upload: 'Upload',
    uploadHint: 'Uploaded photos are added to the product images as well.',
    dropToUpload: 'Drop photos to upload',
    main: 'Main',
    imageName: (n: number) => `Image ${n}`,
    moveUp: (name: string) => `Move ${name} earlier`,
    moveDown: (name: string) => `Move ${name} later`,
    remove: (name: string) => `Remove ${name} from this variant`,
    toggle: (name: string) => `Use ${name} for this variant`,
    count: (n: number) => `${n} image${n === 1 ? '' : 's'}`,
    more: (n: number) => `+${n}`,
    uploading: (n: number) => `Uploading ${n} photo${n === 1 ? '' : 's'}…`,
    cancel: 'Cancel',
    done: 'Done',
  },
  seo: {
    heading: 'Google search preview',
    intro:
      'How this product can appear in Google results. Optional: we fill it in from the title and description.',
    edit: 'Edit',
    title: 'Page title',
    titleHelp: (n: number) => `${n} of 70 characters used`,
    description: 'Meta description',
    descriptionHelp: (n: number) => `${n} of 320 characters used`,
    handle: 'URL handle',
    handlePrefix: '/products/',
    previewLabel: 'Preview',
    previewHint: 'Add a title and description to see how this product might appear on Google.',
  },
  delete: {
    action: 'Delete product',
    title: (name: string) => `Delete ${name}?`,
    body: 'This cannot be undone. Products with orders are archived instead so history stays intact.',
    confirm: 'Delete',
    cancel: 'Cancel',
  },
} as const
