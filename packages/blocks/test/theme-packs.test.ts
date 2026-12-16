import { describe, expect, it } from 'vitest'
import {
  BLOCKS_THEME_PACK,
  BLOCKS_THEME_SECTIONS,
  createBlocksConfig,
  hiddenPackSections,
  SECTION_CATEGORIES,
  sectionCategories,
  ZERO_DRIFT_PACK,
  ZERO_DRIFT_PRODUCT_SECTIONS,
  ZERO_DRIFT_SECTIONS,
} from '../src/puck-config'
import { BLOCKS_ARTICLE_SECTIONS } from '../src/sections/blocks-article-types'
import { BLOCKS_KIT_PAGE_SECTIONS, BLOCKS_KIT_SECTIONS } from '../src/sections/blocks-kit-types'

/** The older sections the Blocks pack has its own version of (`PACK_REPLACES`). */
const BLOCKS_REPLACED = [
  'AnnouncementBar',
  'Hero',
  'FeaturedProducts',
  'CollectionList',
  'ImageWithText',
  'Multicolumn',
  'FeatureCards',
  'Newsletter',
  'NewsletterBand',
  'RichText',
  'Testimonials',
  'Faq',
  'LogoList',
  'Video',
  'RelatedProducts',
  'RecentlyViewed',
  'SaleCountdown',
]

const OUR_GROUPS = ['banners', 'text', 'products', 'media', 'more', 'layout', 'elements']
const zeroDriftTypes = [...ZERO_DRIFT_SECTIONS, ...ZERO_DRIFT_PRODUCT_SECTIONS] as string[]

describe('sectionCategories', () => {
  it('offers only our own groups, with no Zero Drift section, to a store without the pack', () => {
    const categories = sectionCategories()
    expect(Object.keys(categories)).toEqual(OUR_GROUPS)
    const offered = Object.values(categories).flatMap((c) => c?.components ?? [])
    for (const type of zeroDriftTypes) expect(offered, type).not.toContain(type)
    expect(categories.products?.components).toContain('FeaturedProducts')
  })

  it('adds the Zero Drift group after our own groups once the pack is on', () => {
    const categories = sectionCategories([ZERO_DRIFT_PACK])
    expect(Object.keys(categories)).toEqual([...OUR_GROUPS, 'zeroDrift'])
    expect(categories.zeroDrift?.components).toEqual(ZERO_DRIFT_SECTIONS)
    for (const type of ZERO_DRIFT_PRODUCT_SECTIONS)
      expect(categories.products?.components).toContain(type)
  })

  it('ignores packs it does not know', () => {
    expect(sectionCategories(['nope'])).toEqual(sectionCategories())
  })

  it('names every pack section as hidden until its pack is on', () => {
    expect([...hiddenPackSections()].sort()).toEqual(
      [
        ...zeroDriftTypes,
        ...BLOCKS_THEME_SECTIONS,
        ...BLOCKS_ARTICLE_SECTIONS,
        ...BLOCKS_KIT_PAGE_SECTIONS,
        ...BLOCKS_KIT_SECTIONS,
      ].sort(),
    )
    // With both on, only the older sections the Blocks pack replaces stay hidden.
    expect([...hiddenPackSections([ZERO_DRIFT_PACK, BLOCKS_THEME_PACK])]).toEqual(BLOCKS_REPLACED)
  })
})

describe('createBlocksConfig and theme packs', () => {
  it('keeps every Zero Drift section registered, so saved pages render for any store', () => {
    const config = createBlocksConfig(async () => [])
    for (const type of zeroDriftTypes)
      expect(config.components[type as keyof typeof config.components], type).toBeTruthy()
  })

  it("lists the pack's group only for a store that turned it on, after ours", () => {
    const off = Object.keys(createBlocksConfig(async () => []).categories ?? {})
    expect(off).not.toContain('zeroDrift')
    expect(off.slice(0, OUR_GROUPS.length)).toEqual(OUR_GROUPS)
    const on = Object.keys(
      createBlocksConfig(async () => [], { themePacks: [ZERO_DRIFT_PACK] }).categories ?? {},
    )
    expect(on.indexOf('zeroDrift')).toBeGreaterThan(on.indexOf('elements'))
  })

  it('still catalogues every section in SECTION_CATEGORIES, our groups first', () => {
    expect(Object.keys(SECTION_CATEGORIES)).toEqual([...OUR_GROUPS, 'zeroDrift', 'blocksTheme'])
  })
})

describe('Blocks pack replaces older namesakes', () => {
  it('offers only the Blocks announcement bar in a Blocks theme', () => {
    const blocks = hiddenPackSections([BLOCKS_THEME_PACK])
    for (const type of BLOCKS_REPLACED) expect(blocks.has(type), type).toBe(true)
    expect(blocks.has('BlocksAnnouncementBar')).toBe(false)
    const offered = Object.values(sectionCategories([BLOCKS_THEME_PACK])).flatMap(
      (c) => c?.components ?? [],
    )
    expect(offered).not.toContain('AnnouncementBar')
    expect(offered).toContain('BlocksAnnouncementBar')
  })

  it('keeps them for every other theme', () => {
    expect(hiddenPackSections([]).has('AnnouncementBar')).toBe(false)
    expect(hiddenPackSections([ZERO_DRIFT_PACK]).has('AnnouncementBar')).toBe(false)
  })
})
