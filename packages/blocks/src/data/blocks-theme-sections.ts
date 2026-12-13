/**
 * Copy for the Blocks theme's page sections and their new blocks (`sections/blocks-theme-page.tsx`
 * and friends): settings labels, editor hints and the words a new section starts with. Plain
 * words for merchants; no dashes. Section and block names live in `blocks-theme.ts` → `labels`.
 */
export const blocksSectionsContent = {
  dismiss: 'Close',
  icons: {
    search: 'Search',
    account: 'Account',
    cart: (count: number) =>
      count > 0 ? `Cart, ${count} ${count === 1 ? 'item' : 'items'}` : 'Cart',
    openMenu: 'Open menu',
    closeMenu: 'Close menu',
  },
  card: {
    placeholderTitle: 'Product title',
    placeholderPrice: '₹1,999',
    soldOut: 'Sold out',
    preorder: 'Pre-order',
  },
  /** Editor-only hints, never on the live site. */
  hints: {
    noProducts: 'No products to show yet. Pick a collection, or add products to your store.',
    pickProduct: 'Choose a product for this card.',
  },
  fields: {
    sectionLink: 'Link (whole bar)',
    dismissible: 'Shoppers can close it',
    sticky: 'Stick to the top',
    divider: 'Line under it',
    showCount: 'Show item count',
    menuLayout: 'Layout',
    hideOnPhone: 'Hide on phone',
    backgroundImage: 'Background image',
    backgroundVideo: 'Background video link (MP4)',
    overlay: 'Overlay darkness (%)',
    height: 'Height',
    small: 'Small',
    medium: 'Medium',
    large: 'Large',
    product: 'Product',
    collection: 'Collection',
    limit: 'Products to show',
    layout: 'Layout',
    grid: 'Grid',
    carousel: 'Carousel',
    columns: 'Columns',
    phoneColumns: 'Columns on phone',
    gap: 'Gap',
    ratio: 'Picture shape',
    square: 'Square',
    portrait: 'Portrait',
    landscape: 'Landscape',
    showBadge: 'Show badge',
    showVendor: 'Show brand',
    badgeText: 'Text',
    badgeVariant: 'Style',
    filled: 'Filled',
    soft: 'Soft',
    outline: 'Outline',
  },
  defaults: {
    announcement: '<p>Free shipping on prepaid orders across India</p>',
    heroHeading: 'Gear that keeps up with you',
    heroText: '<p>New drops every week, shipped fast across India.</p>',
    shopAll: 'Shop all',
    learnMore: 'Learn more',
    featuredHeading: 'Featured products',
    viewAll: 'View all',
    badge: 'New',
  },
}
