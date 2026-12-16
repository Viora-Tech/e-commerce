/**
 * SOURCE OF TRUTH: the Add popover's section categories (Figma 1231:163) — WHAT: short groups
 * (at most 8 each, except Page sections and Build your own) by what a merchant is looking for, in
 * the order they show / WHY: the
 * library's own categories (`SECTION_CATEGORIES`, Banners 17) are too long to scan / WHERE: read
 * by `use-add-picker.ts`; titles in `data/customize-add-section.ts` (`groups`).
 *
 * Which sections a store can add is still `sectionCategories(themePacks)`; a section listed here
 * that the store cannot add is left out, and one the store can add that is not listed lands in
 * "More". Plain data, no JSX.
 */

/** The parts of "Build your own", each under its own small label, in the order they show. */
export const BUILD_PARTS = [
  {
    id: 'layoutMotion',
    types: [
      'KitSection',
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
    ],
  },
  {
    id: 'proof',
    types: [
      'KitRating',
      'KitReviewCards',
      'KitReviewers',
      'KitReviewPhotos',
      'KitReviewWrite',
      'KitStat',
      'KitStockCount',
    ],
  },
  { id: 'frames', types: ['KitMarketPicker', 'KitDropdown', 'KitForm', 'KitPopup', 'KitSticky'] },
  {
    id: 'productPage',
    types: [
      'KitProductTrail',
      'KitProductEmi',
      'KitProductUpi',
      'KitProductStock',
      'KitProductSpecs',
      'KitProductTrust',
      'KitProductFolds',
      'KitProductWriteUp',
      'KitProductReviews',
      'KitAddOns',
      'KitSizeGuide',
      'KitSizeTable',
    ],
  },
] as const satisfies readonly { id: string; types: readonly string[] }[]

export type BuildPartId = (typeof BUILD_PARTS)[number]['id']

export const PICKER_GROUPS = [
  { id: 'new', types: ['SaleCountdown', 'ProductLaunch', 'OffersStrip', 'StoreLocator'] },
  {
    id: 'hero',
    types: [
      'Hero',
      'ImageBanner',
      'SplitHero',
      'VideoHero',
      'SpotlightHero',
      'GridHero',
      'RotatingHero',
      'ShowcaseHero',
    ],
  },
  {
    id: 'products',
    types: [
      'FeaturedProducts',
      'ProductGrid',
      'FeaturedProduct',
      'FeaturedCarousel',
      'RelatedProducts',
      'RecentlyViewed',
      'PerfectMatch',
    ],
  },
  {
    id: 'collections',
    types: ['CollectionList', 'CollectionGrid', 'CategoryPanels', 'DropsTeaser', 'DropReveal'],
  },
  // One group for the sections a page template is built around: the Blocks theme's main product,
  // collection, cart, search, blog post and 404 sections (`BLOCKS_PICKER_LEADS`), then other themes' older
  // product-page sections. It may hold more than 8.
  {
    id: 'pageSections',
    types: [
      'ProductTabs',
      'ProductSpecs',
      'ProductSpecStrip',
      'ProductFeatures',
      'ProductSizeGuide',
      'ProductSizeTable',
      'ProductReviews',
      'StickyAtc',
    ],
  },
  {
    id: 'promo',
    types: [
      'ImageWithText',
      'CtaBanner',
      'CtaSplit',
      'CtaCard',
      'AnnouncementBar',
      'PromoBento',
      'LatestDrop',
      'ShipsToday',
    ],
  },
  {
    id: 'story',
    types: [
      'Testimonials',
      'TestimonialGrid',
      'TestimonialSpotlight',
      'TestimonialMarquee',
      'ReviewsShowcase',
      'Reviews',
      'TrustBadges',
      'Timeline',
    ],
  },
  { id: 'logos', types: ['LogoList', 'LogoCloud', 'LogoMarquee', 'LogoCarousel', 'BrandLab'] },
  {
    id: 'text',
    types: [
      'RichText',
      'Multicolumn',
      'FeatureCards',
      'FeatureSteps',
      'FeatureChecklist',
      'BentoGrid',
      'ComparisonTable',
      'PricingCards',
    ],
  },
  { id: 'numbers', types: ['StatsCounter', 'StatsCards', 'TeamGrid'] },
  { id: 'media', types: ['Video', 'Gallery', 'Lookbook', 'ImageComparison', 'SocialWall'] },
  {
    id: 'engage',
    types: [
      'Newsletter',
      'NewsletterBand',
      'Faq',
      'FaqAccordion',
      'FaqSplit',
      'BlogPosts',
      'NotesSeries',
      'DiscordCta',
    ],
  },
  { id: 'popups', types: ['SignupPopup', 'WhatsappChat', 'MobileDock'] },
  // The shared Blocks kit (`@commerce/blocks` sections/blocks-kit-types.ts, a test keeps it equal),
  // as one group with a small label over each part (`BUILD_PARTS`).
  { id: 'buildYourOwn', types: [...BUILD_PARTS.flatMap((p) => p.types)] },
] as const satisfies readonly { id: string; types: readonly string[] }[]

/**
 * The Blocks theme's own sections, first in their group. Each one's pack hides the older namesake
 * it replaces (`PACK_REPLACES` in `@commerce/blocks`), so a group still shows at most 8.
 */
export const BLOCKS_PICKER_LEADS: Partial<Record<(typeof PICKER_GROUPS)[number]['id'], string[]>> =
  {
    hero: ['BlocksHero', 'BlocksSlideshow'],
    products: ['BlocksFeaturedProducts', 'BlocksRelatedProducts', 'BlocksRecentlyViewed'],
    collections: ['BlocksCollectionList'],
    pageSections: [
      'BlocksMainProduct',
      'BlocksMainCollection',
      'BlocksMainCart',
      'BlocksMainSearch',
      'BlocksMainArticle',
      'BlocksMainNotFound',
    ],
    promo: ['BlocksAnnouncementBar', 'BlocksImageWithText', 'BlocksSaleBanner', 'BlocksMultirow'],
    text: ['BlocksFeatures', 'BlocksRichText'],
    engage: ['BlocksNewsletter', 'BlocksFaq', 'BlocksContactForm', 'BlocksMorePosts'],
    story: ['BlocksTestimonials'],
    logos: ['BlocksLogoList'],
    media: ['BlocksVideo'],
  }

export type PickerGroupId = (typeof PICKER_GROUPS)[number]['id'] | 'more'

/** The most a group holds before the rest spill into the next "More" group. */
const MAX_PER_GROUP = 8

/** Groups that keep all their sections, however many: one list per kind is easier to scan. */
const UNCAPPED: ReadonlySet<PickerGroupId> = new Set(['pageSections', 'buildYourOwn'])

export type PickerGroup = {
  id: PickerGroupId | `more-${number}`
  types: string[]
  /** Build your own: the part whose small label goes above each of these sections. */
  parts?: Record<string, BuildPartId>
}

/**
 * The groups for the sections a store can add (`available`, in library order): each group's
 * own sections it can add, then whatever is left in "More" groups of at most 8. Build your own
 * marks the first section of each of its parts, for the part's label.
 */
export function pickerGroups(available: readonly string[]): PickerGroup[] {
  const can = new Set(available)
  const withLeads = PICKER_GROUPS.map((g) => ({
    id: g.id,
    leads: (BLOCKS_PICKER_LEADS[g.id] ?? []).filter((t) => can.has(t)).length,
    types: [...(BLOCKS_PICKER_LEADS[g.id] ?? []), ...g.types],
  }))
  const listed = new Set<string>(withLeads.flatMap((g) => g.types))
  // A group's Blocks leads come on top of its 8, so one lead too many never leaves a lone
  // section in "More"; past that, what does not fit moves on to "More".
  const spill: string[] = []
  const groups: PickerGroup[] = withLeads.map((g) => {
    const types = g.types.filter((t) => can.has(t))
    const max = UNCAPPED.has(g.id)
      ? types.length
      : Math.max(MAX_PER_GROUP, Math.min(types.length, MAX_PER_GROUP + g.leads))
    spill.push(...types.slice(max))
    return { id: g.id, types: types.slice(0, max) }
  })
  const build = groups.find((g) => g.id === 'buildYourOwn')
  if (build && build.types.length > 0) {
    const parts: Record<string, BuildPartId> = {}
    for (const part of BUILD_PARTS) {
      const first = build.types.find((t) => (part.types as readonly string[]).includes(t))
      if (first) parts[first] = part.id
    }
    build.parts = parts
  }
  const rest = [...spill, ...available.filter((t) => !listed.has(t))]
  for (let i = 0; i < rest.length; i += MAX_PER_GROUP) {
    groups.push({
      id: i === 0 ? 'more' : `more-${i / MAX_PER_GROUP}`,
      types: rest.slice(i, i + MAX_PER_GROUP),
    })
  }
  return groups.filter((g) => g.types.length > 0)
}

/** Templates built around one main section: their "+" opens Page sections. */
const PAGE_TEMPLATES: ReadonlySet<string> = new Set([
  'product',
  'collection',
  'cart',
  'search',
  'article',
  'not_found',
])

/**
 * The group to open (the only one open) for a "+": a product, collection, cart, search, blog post or 404 page
 * wants its page sections, the top of any other page a hero, anywhere else what is new.
 */
export function likelyGroup(template: string | null, index: number): PickerGroupId {
  if (template && PAGE_TEMPLATES.has(template)) return 'pageSections'
  if (index === 0) return 'hero'
  return 'new'
}
