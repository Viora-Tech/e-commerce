import { kitOverlaysChildren, kitOverlaysTypes } from '../data/kit-added/overlays'
import { kitPagesChildren, kitPagesTypes } from '../data/kit-added/pages'
import { kitProductChildren, kitProductTypes } from '../data/kit-added/product'
import { kitToolsChildren, kitToolsTypes } from '../data/kit-added/tools'

/**
 * The Blocks kit's block types (`./blocks-kit.tsx`). Only plain data files are imported, so the
 * Blocks theme's group slots (`BLOCKS_IN_GROUPS`) and the theme pack can list them without an
 * import cycle. Product page, overlay, content page and tool page blocks keep their own lists in
 * `data/kit-added/`, so work on one of them never touches this file.
 */
export const BLOCKS_KIT_SECTIONS = [
  'KitVideo',
  'KitCountdown',
  'KitCarousel',
  'KitMarquee',
  'KitColumns',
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
  ...kitProductTypes,
  ...kitOverlaysTypes,
  ...kitPagesTypes,
  ...kitToolsTypes,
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
  ...kitProductChildren,
  ...kitOverlaysChildren,
  ...kitPagesChildren,
  ...kitToolsChildren,
] as const
export type BlocksKitChild = (typeof BLOCKS_KIT_CHILDREN)[number]
