/**
 * SOURCE OF TRUTH: the Add popover's section categories (Figma 1231:163) — WHAT: short groups
 * (at most 8 each) by what a merchant is looking for, in the order they show / WHY: the
 * library's own categories (`SECTION_CATEGORIES`, Banners 17) are too long to scan / WHERE: read
 * by `use-add-picker.ts`; titles in `data/customize-add-section.ts` (`groups`).
 *
 * Which sections a store can add is still `sectionCategories(themePacks)`; a section listed here
 * that the store cannot add is left out, and one the store can add that is not listed lands in
 * "More". Plain data, no JSX.
 */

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
  {
    id: 'productPage',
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
  // The Blocks theme's page sections lead these (`BLOCKS_PICKER_LEADS`); other themes place
  // their main sections by template, so these stay empty there.
  { id: 'collectionPage', types: [] },
  { id: 'cartPage', types: [] },
  { id: 'searchPage', types: [] },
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
  // The shared Blocks kit (`@commerce/blocks` sections/blocks-kit-types.ts, a test keeps it equal).
  {
    id: 'blocks',
    types: [
      'KitSection',
      'KitVideo',
      'KitCountdown',
      'KitCarousel',
      'KitMarquee',
      'KitTabs',
      'KitAccordion',
      'KitPanels',
    ],
  },
  { id: 'blocksProof', types: ['KitRating', 'KitReviewCards', 'KitStat', 'KitStockCount'] },
  { id: 'blocksFrames', types: ['KitForm', 'KitPopup', 'KitSticky'] },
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
    collectionPage: ['BlocksMainCollection'],
    cartPage: ['BlocksMainCart'],
    searchPage: ['BlocksMainSearch'],
    promo: ['BlocksAnnouncementBar', 'BlocksImageWithText', 'BlocksSaleBanner', 'BlocksMultirow'],
    text: ['BlocksFeatures', 'BlocksRichText'],
    engage: ['BlocksNewsletter', 'BlocksFaq', 'BlocksContactForm'],
    story: ['BlocksTestimonials'],
    logos: ['BlocksLogoList'],
    media: ['BlocksVideo'],
    productPage: ['BlocksMainProduct'],
  }

export type PickerGroupId = (typeof PICKER_GROUPS)[number]['id'] | 'more'

/** The most a group holds before the rest spill into the next "More" group. */
const MAX_PER_GROUP = 8

/**
 * The groups for the sections a store can add (`available`, in library order): each group's
 * own sections it can add, then whatever is left in "More" groups of at most 8.
 */
export function pickerGroups(
  available: readonly string[],
): { id: PickerGroupId | `more-${number}`; types: string[] }[] {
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
  const groups: { id: PickerGroupId | `more-${number}`; types: string[] }[] = withLeads.map((g) => {
    const types = g.types.filter((t) => can.has(t))
    const max = Math.max(MAX_PER_GROUP, Math.min(types.length, MAX_PER_GROUP + g.leads))
    spill.push(...types.slice(max))
    return { id: g.id, types: types.slice(0, max) }
  })
  const rest = [...spill, ...available.filter((t) => !listed.has(t))]
  for (let i = 0; i < rest.length; i += MAX_PER_GROUP) {
    groups.push({
      id: i === 0 ? 'more' : `more-${i / MAX_PER_GROUP}`,
      types: rest.slice(i, i + MAX_PER_GROUP),
    })
  }
  return groups.filter((g) => g.types.length > 0)
}

/**
 * The group to open first for a "+": the top of a page wants a hero, a product page its
 * product sections, anywhere else what is new.
 */
export function likelyGroup(template: string | null, index: number): PickerGroupId {
  if (template === 'product') return 'productPage'
  if (template === 'collection') return 'collectionPage'
  if (template === 'cart') return 'cartPage'
  if (template === 'search') return 'searchPage'
  if (index === 0) return 'hero'
  return 'new'
}
