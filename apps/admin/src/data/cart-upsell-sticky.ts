/** Copy for the Cart drawer app's Sticky cart page (Upcart's): the floating cart button's switch, icon, position, devices, pages, count badge and custom CSS, with its preview. */

export const cartUpsellStickyContent = {
  title: 'Sticky cart',
  back: 'Cart drawer',
  loadFailed: 'Could not load the sticky cart',
  saved: 'Sticky cart saved',
  failed: 'Could not save. Try again.',
  enabled: 'Sticky cart button on',
  disabled: 'Sticky cart button off',
  save: 'Save',
  design: {
    title: 'Button design',
    intro: 'A round cart button that stays in a corner as shoppers scroll. It opens the cart.',
    icon: 'Cart icon',
    icons: { bag: 'Bag', basket: 'Basket', cart: 'Cart' },
    colours: 'Colours come from your theme’s buttons, so the button matches your store.',
    position: 'Position',
    positions: { bottomRight: 'Bottom right', bottomLeft: 'Bottom left' },
    devices: 'Devices',
    deviceOptions: {
      all: 'Show on all devices',
      desktop: 'Computers only',
      mobile: 'Phones only',
    },
    pages: 'Show on',
    pageOptions: {
      all: 'Every page',
      shopping: 'Product and collection pages',
      notHome: 'Every page but the home page',
    },
    showCount: 'Show the number of items',
  },
  css: {
    title: 'Custom CSS',
    help: 'Rules apply to the button only (.cu-sticky). Imports and url() are removed.',
  },
  preview: {
    label: 'Preview',
    cart: 'Open cart',
  },
}
