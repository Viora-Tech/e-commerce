/**
 * Copy for the Blocks theme's page sections and their new blocks (`sections/blocks-theme-page.tsx`
 * and friends): settings labels, editor hints and the words a new section starts with. Plain
 * words for merchants; no dashes. Section and block names live in `blocks-theme.ts` → `labels`.
 */
export const blocksSectionsContent = {
  dismiss: 'Close',
  fields: {
    sectionLink: 'Link (whole bar)',
    dismissible: 'Shoppers can close it',
  },
  defaults: {
    announcement: '<p>Free shipping on prepaid orders across India</p>',
  },
}
