/**
 * Copy for the Theme settings groups of "Editor sidebars · Shopify copy", frames 62 to 66: Logo and
 * favicon, Product cards, Cart, Social media and Theme style.
 * Hindi overlay: `data/hi/customize-theme-settings.ts`.
 */
export const customizeThemeSettingsContent = {
  brand: {
    logo: 'Logo',
    widthDesktop: 'Width on desktop',
    widthPhone: 'Width on phone',
    darkLogo: 'Logo on dark pages',
    darkLogoUnset: 'Uses the main logo',
    favicon: 'Favicon',
    faviconSize: '32 × 32 px',
    faviconHelp: '32 × 32 px, square works best',
    select: 'Select',
    change: 'Change',
    remove: 'Remove',
    changeOf: (name: string) => `Change ${name}`,
    selectOf: (name: string) => `Select ${name}`,
    removeOf: (name: string) => `Remove ${name}`,
    emptyLibrary: 'No images yet. Upload some under Content › Files.',
  },
  cards: {
    style: 'Card style',
    styles: { standard: 'Standard', minimal: 'Minimal' },
    shape: 'Image shape',
    shapes: { square: 'Square', portrait: 'Portrait', landscape: 'Landscape', natural: 'Natural' },
    brand: 'Brand',
    rating: 'Rating',
    saleBadge: 'Sale badge',
    hoverImage: 'Second picture on hover',
    quickAdd: 'Quick add',
    wishlist: 'Wishlist',
    radius: 'Corner radius',
    /** The small card at the top of the group: made-up words, no product of the store's. */
    sample: {
      label: 'Preview of a product card',
      brand: 'Brand',
      title: 'Product name',
      rating: '4.8',
      price: '₹4,499',
      sale: 'Sale',
    },
  },
  cart: {
    tap: 'When someone taps the bag',
    types: { page: 'Cart page', drawer: 'Drawer' },
    does: {
      page: 'Opens the full cart page.',
      drawer: 'Slides the cart in from the side, so shoppers stay on the page.',
    },
    freeShippingBar: 'Free shipping bar',
    /** "Counts towards ₹999, from Shipping settings", the last words a link. */
    countsTowards: (amount: string) => `Counts towards ${amount}, from`,
    noAmount: 'Shows once a rate is free above an amount, in',
    shippingSettings: 'Shipping settings',
    /** The Delivery options app sets the prices: the cart then promises no free shipping. */
    byApp: 'Not shown now: shipping prices come from',
    deliveryOptions: 'Delivery options',
    orderNote: 'Order note',
    noteNotKept: 'Orders keep the note once Order notes is on, in',
    checkoutSettings: 'Checkout settings',
  },
  social: {
    help: 'Full links or @names both work.',
    invalid: 'Enter a full link or an @name',
    invalidPhone: 'Enter a phone number or a full link',
    platforms: {
      instagram: 'Instagram',
      whatsapp: 'WhatsApp',
      youtube: 'YouTube',
      facebook: 'Facebook',
      twitter: 'X',
      discord: 'Discord',
    },
  },
  style: {
    sample: 'Aa',
    confirmTitle: (name: string) => `Apply ${name}?`,
    confirmBody:
      'This replaces your colours, fonts, buttons, spacing and product card settings. Your logo and favicon stay.',
    apply: 'Apply',
    applied: (name: string) => `${name} applied`,
    undo: 'Undo',
    resetTo: (name: string) => `Reset to ${name}`,
    resetTitle: (name: string) => `Reset to ${name}?`,
    reset: 'Reset',
  },
}
