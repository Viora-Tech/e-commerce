/** Copy for the Cart drawer app's editor in Upcart's layout: the cart switcher bar, module groups and names, Active/Disabled with Enable, the cart version select, and the new modules (Recommendations, Additional notes, Custom HTML and CSS). */

export const cartUpsellEditorContent = {
  bar: {
    back: 'All carts',
    switchCart: 'Switch cart',
    rename: 'Rename cart',
    status: {
      draft: 'Draft',
      live: 'Live',
      changes: 'Live · unpublished changes',
      test: 'Test',
    },
    showItems: 'Show items in cart',
    preview: 'Preview in store',
    previewFailed: 'Could not make the preview link',
    renameFailed: 'Could not rename the cart',
    publish: 'Publish',
    makeLive: 'Make live',
  },
  version: {
    label: 'Cart version',
    draft: 'Working draft (current)',
    live: 'Live version',
    liveHelp: 'Starts the draft again from what shoppers see now. Save draft to keep it.',
    noLive: 'Not published yet',
  },
  groups: { general: 'General', body: 'Body', footer: 'Footer', more: 'Settings' },
  sections: {
    design: 'Design',
    settings: 'Header',
    announcement: 'Announcements',
    timer: 'Countdown timer',
    rewards: 'Tiered rewards',
    recommendations: 'Recommendations',
    lineItems: 'Cart items',
    upsells: 'Upsells',
    notes: 'Additional notes',
    addons: 'Add-ons',
    discountCode: 'Discount codes',
    savings: 'You save',
    subtotal: 'Cart summary',
    trust: 'Trust badges',
    paymentIcons: 'Payment icons',
    checkout: 'Checkout button',
    code: 'Custom code',
  },
  hiddenIcon: (name: string) => `${name} is off`,
  module: {
    active: 'Active',
    disabled: 'Disabled',
    alwaysOn: 'Always on',
    enable: 'Enable',
    disable: 'Disable',
  },
  recommendations: {
    intro:
      'Products shown on an empty cart, so a shopper who opens it has somewhere to go. They come from your upsell picks or, on automatic, your best matches.',
    title: 'Heading',
  },
  notes: {
    intro:
      'A box for a note with the order. Checkout starts its order note with what the shopper typed (turn on order notes in Settings, Checkout).',
    title: 'Notes title',
    placeholder: 'Notes placeholder',
  },
  code: {
    css: 'Custom CSS',
    html: 'Custom HTML',
    cssHelp:
      'Rules apply inside the cart drawer only. Imports and url() are removed. Use the drawer’s classes, like .cu-drawer h2.',
    htmlHelp:
      'Shown at the bottom of the cart’s list. Text, links, pictures and YouTube or Vimeo videos stay; scripts, styles and forms are removed.',
    /** Text typed into Custom CSS (no `{`): it never shows to shoppers (owner, 12 Dec 2026). */
    notCss: 'This box is for CSS only. Use Custom HTML or Announcements for text.',
  },
  notYet: {
    title: 'Not in this cart',
    body: 'Subscription upgrades need products sold on subscription, which your store does not have. Express payments (one-tap UPI) are at the top of checkout, where the address is filled.',
  },
}
