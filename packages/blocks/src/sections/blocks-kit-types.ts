/**
 * The Blocks kit's block types (`./blocks-kit.tsx`), with no imports, so the Blocks theme's
 * group slots (`BLOCKS_IN_GROUPS`) and the theme pack can list them without an import cycle.
 */
export const BLOCKS_KIT_SECTIONS = [
  'KitVideo',
  'KitCountdown',
  'KitCarousel',
  'KitMarquee',
  'KitTabs',
  'KitTabsHeading',
  'KitSlideNumber',
  'KitAccordion',
  'KitPanels',
  'KitMosaic',
  'KitOrbit',
  'KitHeadline',
  'KitBrandTile',
  'KitUnbox',
  'KitPosts',
  'KitSocialPost',
  'KitProduct',
  'KitProductPicture',
  'KitProductLink',
  'KitRating',
  'KitReviewCards',
  'KitReviewers',
  'KitReviewPhotos',
  'KitReviewWrite',
  'KitStat',
  'KitStockCount',
  'KitMarketPicker',
  'KitDropdown',
  'KitForm',
  'KitPopup',
  'KitSticky',
] as const
export type BlocksKitSection = (typeof BLOCKS_KIT_SECTIONS)[number]

/** Kit page sections: they sit on the page, never inside a group. */
export const BLOCKS_KIT_PAGE_SECTIONS = ['KitSection'] as const
export type BlocksKitPageSection = (typeof BLOCKS_KIT_PAGE_SECTIONS)[number]

/** Kit blocks that only go inside one parent (a Tab in Tabs, a row in an Accordion). */
export const BLOCKS_KIT_CHILDREN = [
  'KitTab',
  'KitAccordionItem',
  'KitFormField',
  'KitPanel',
  'KitTile',
  'KitOrbitItem',
  'KitUnboxBox',
  'KitPostCard',
  'KitPostText',
  'KitMenuRow',
] as const
export type BlocksKitChild = (typeof BLOCKS_KIT_CHILDREN)[number]
