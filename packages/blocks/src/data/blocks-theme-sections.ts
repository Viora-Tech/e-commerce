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
  },
  defaults: {
    announcement: '<p>Free shipping on prepaid orders across India</p>',
    heroHeading: 'Gear that keeps up with you',
    heroText: '<p>New drops every week, shipped fast across India.</p>',
    shopAll: 'Shop all',
    learnMore: 'Learn more',
  },
}
