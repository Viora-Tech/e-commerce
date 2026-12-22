/**
 * The words the Blocks footer's styles start with (`../sections/blocks-footer-styles.ts`): store
 * content the merchant edits on the canvas, English like every block's starting words. Group
 * names are what Layers calls each group.
 */
export const blocksFooterStylesContent = {
  groups: {
    top: 'Top',
    brand: 'Brand',
    links: 'Links',
    bottom: 'Bottom',
    more: 'More links',
    moreHeading: 'Heading row',
    moreLinks: 'Link columns',
    quick: 'Quick links',
    quickList: 'Link list',
    quickLink: 'Link',
    newsletter: 'Newsletter',
    newsletterWords: 'Words',
    row: 'Row',
  },
  tagline: '<p>Thoughtful goods, made to last. Shipped across India.</p>',
  /** The four link columns: heading and the store menu each one shows. */
  menus: [
    { heading: 'Shop', menu: 'footer-shop' },
    { heading: 'Help', menu: 'footer-help' },
    { heading: 'About', menu: 'footer-about' },
    { heading: 'Legal', menu: 'footer-legal' },
  ],
  /** "Store and links, big": wide sections under the footer, each a heading and 4 menus. */
  wide: [
    {
      heading: 'Shop by category',
      menus: [
        { heading: 'Clothing', menu: 'footer-clothing' },
        { heading: 'Home', menu: 'footer-home' },
        { heading: 'Accessories', menu: 'footer-accessories' },
        { heading: 'Gifts', menu: 'footer-gifts' },
      ],
    },
    {
      heading: 'Popular right now',
      menus: [
        { heading: 'New in', menu: 'footer-new-in' },
        { heading: 'Bestsellers', menu: 'footer-bestsellers' },
        { heading: 'Under ₹999', menu: 'footer-under-999' },
        { heading: 'Sale', menu: 'footer-sale' },
      ],
    },
  ],
  seeAll: 'See all →',
  /** "Links with badges": the list on the left, an icon before each link. */
  quickHeading: 'Quick links',
  quickLinks: [
    { label: 'New arrivals', href: '/collections/new', icon: 'sparkles', badge: 'New' },
    { label: 'Sale', href: '/collections/sale', icon: 'percent', badge: 'Sale' },
    { label: 'Gift cards', href: '/products/gift-card', icon: 'gift', badge: '' },
    { label: 'Track your order', href: '/pages/track-order', icon: 'truck', badge: '' },
    { label: 'Return or claim', href: '/returns', icon: 'refresh', badge: '' },
  ],
  /** "Newsletter first": the band on top. */
  newsletterHeading: 'Join our newsletter',
  newsletterText: '<p>New drops, offers and stories, once a week. No spam.</p>',
  subscribe: 'Subscribe',
} as const
