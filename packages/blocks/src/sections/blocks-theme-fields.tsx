import type { ComponentConfig, Fields } from '@puckeditor/core'
import {
  BLOCK_COLOUR_KEYS,
  type LeafBoxProps,
  leafBox,
} from '../components/blocks-theme/blocks-theme-styles'
import { blocksThemeContent as copy } from '../data/blocks-theme'
import { CUSTOM_CSS_FIELD } from '../section-settings'
import { BLOCKS_KIT_SECTIONS } from './blocks-kit-types'
import type { SectionMetadata } from './dynamic'
import { imageField } from './framed'

/**
 * The Blocks theme's field builders and the `block` config helper (`./blocks-theme.tsx` holds
 * the blocks themselves): every field is filed under a panel section (`section`, which the
 * admin's inspector draws as Shopify Horizon's small titles), colours are colour pickers and
 * padding is per side.
 */

export const BLOCKS_THEME_SECTIONS = [
  'BlocksFooter',
  'BlocksAnnouncementBar',
  'BlocksGroup',
  'BlocksHeading',
  'BlocksText',
  'BlocksButton',
  'BlocksMenu',
  'BlocksLogo',
  'BlocksSocialIcons',
  'BlocksEmailSignup',
  'BlocksCopyright',
  'BlocksPaymentIcons',
  'BlocksDivider',
  'BlocksHeader',
  'BlocksSearchIcon',
  'BlocksAccountIcon',
  'BlocksCartIcon',
  'BlocksMobileMenu',
  'BlocksHero',
  'BlocksBadge',
  'BlocksProductCard',
  'BlocksProductGrid',
  'BlocksFeaturedProducts',
  'BlocksGrid',
  'BlocksCollectionCard',
  'BlocksCollectionList',
  'BlocksImage',
  'BlocksIcon',
  'BlocksImageWithText',
  'BlocksFeatures',
  'BlocksNewsletter',
  'BlocksCardImage',
  'BlocksCardTitle',
  'BlocksCardPrice',
  'BlocksCardRating',
  'BlocksCardBadge',
  'BlocksCardSwatches',
  'BlocksCardQuickAdd',
  'BlocksCardWishlist',
  'BlocksProductGallery',
  'BlocksProductTitle',
  'BlocksProductPrice',
  'BlocksProductRating',
  'BlocksVariantPicker',
  'BlocksStockNote',
  'BlocksBuyButtons',
  'BlocksDeliveryEstimate',
  'BlocksProductDescription',
  'BlocksProductShare',
  'BlocksMainProduct',
  'BlocksCollectionBanner',
  'BlocksProductCount',
  'BlocksSortSelect',
  'BlocksFacetFilters',
  'BlocksActiveFilters',
  'BlocksResultsGrid',
  'BlocksPagination',
  'BlocksEmptyState',
  'BlocksMainCollection',
  'BlocksCartTitle',
  'BlocksCartLines',
  'BlocksCartNote',
  'BlocksFreeShipping',
  'BlocksCartSummary',
  'BlocksCheckoutButton',
  'BlocksCartContents',
  'BlocksMainCart',
  'BlocksSearchBox',
  'BlocksPredictiveSearch',
  'BlocksMainSearch',
  'BlocksSlide',
  'BlocksSlideshow',
  'BlocksLogoList',
  'BlocksTestimonials',
  'BlocksFaq',
  'BlocksRichText',
  'BlocksVideo',
  'BlocksMultirow',
  'BlocksRelatedProducts',
  'BlocksRecentlyViewed',
  'BlocksSaleBanner',
  'BlocksContactForm',
] as const
export type BlocksThemeSection = (typeof BLOCKS_THEME_SECTIONS)[number]
export type BlocksThemeProps = Record<BlocksThemeSection, Record<string, unknown>>

/** The page sections (each a "section is a Group" wrapper); everything else goes inside them. */
export const BLOCKS_PAGE_SECTIONS: readonly BlocksThemeSection[] = [
  'BlocksFooter',
  'BlocksAnnouncementBar',
  'BlocksHeader',
  'BlocksHero',
  'BlocksFeaturedProducts',
  'BlocksCollectionList',
  'BlocksImageWithText',
  'BlocksFeatures',
  'BlocksNewsletter',
  'BlocksMainProduct',
  'BlocksMainCollection',
  'BlocksMainCart',
  'BlocksMainSearch',
  'BlocksSlideshow',
  'BlocksLogoList',
  'BlocksTestimonials',
  'BlocksFaq',
  'BlocksRichText',
  'BlocksVideo',
  'BlocksMultirow',
  'BlocksRelatedProducts',
  'BlocksRecentlyViewed',
  'BlocksSaleBanner',
  'BlocksContactForm',
]

/** What a group (and a section) takes: every block and group, never a section. */
export const BLOCKS_IN_GROUPS: string[] = [
  ...BLOCKS_THEME_SECTIONS.filter((t) => !BLOCKS_PAGE_SECTIONS.includes(t)),
  // The shared Blocks kit (video, countdown …, `./blocks-kit.tsx`).
  ...BLOCKS_KIT_SECTIONS,
]

export const f = copy.fields
const labels = copy.labels
export const S = copy.sections

/** A field filed under one of the panel's sections (the admin draws the titles). */
export const inSection = <T extends object>(section: string, field: T) => ({ ...field, section })

/** A product grid's "On phone": one or two columns, or one sideways row. */
export const phoneLayout = (label: string) =>
  segments(label, [
    ['1', f.oneColumn],
    ['2', f.twoColumns],
    ['carousel', f.phoneCarousel],
  ])
export const phoneLayoutOf = (value: unknown): number | 'carousel' =>
  value === 'carousel' ? 'carousel' : Number(value)

export const slot = { type: 'slot', label: f.content, allow: BLOCKS_IN_GROUPS } as const
export const px = (label: string, max = 200) => ({ type: 'number', label, min: 0, max }) as const
export const yesNo = (label: string) =>
  ({
    type: 'radio',
    label,
    options: [
      { label: f.yes, value: true },
      { label: f.no, value: false },
    ],
  }) as const
export const choice = (label: string, options: [string, string][]) =>
  ({
    type: 'select',
    label,
    options: options.map(([value, text]) => ({ label: text, value })),
  }) as const
/** Shopify's segmented buttons (the admin draws a radio with a few options as one). */
export const segments = (label: string, options: [string, string][]) =>
  ({
    type: 'radio',
    label,
    options: options.map(([value, text]) => ({ label: text, value })),
  }) as const

/** The screens a block is drawn on (`SHOW_ON` in the Group block). */
export const showOnField = () =>
  choice(f.showOn, [
    ['all', f.showAll],
    ['phone', f.showPhone],
    ['phoneTablet', f.showPhoneTablet],
    ['tabletUp', f.showTabletUp],
    ['computer', f.showComputer],
  ])

const PRESETS: [string, string][] = [
  ['p', f.paragraph],
  ['h1', f.heading1],
  ['h2', f.heading2],
  ['h3', f.heading3],
  ['h4', f.heading4],
  ['h5', f.heading5],
  ['h6', f.heading6],
]
/** A heading's tag: H1 to H6, or a plain line. */
export const HEADING_LEVELS: [string, string][] = [
  ...[1, 2, 3, 4, 5, 6].map((n): [string, string] => [`h${n}`, `H${n}`]),
  ['p', f.paragraph],
]
export const preset = () =>
  inSection(S.typography, { ...choice(f.preset, PRESETS), help: f.presetHelp })

/** A colour override: the colour picker, empty = the theme's colour. */
const colour = (label: string) => ({ type: 'text', label, colourPicker: true }) as const

/** A block's colour settings (under Appearance) and their empty defaults. */
export function coloursField(type: BlocksThemeSection) {
  const keys = BLOCK_COLOUR_KEYS[type] ?? []
  return {
    type: 'object',
    label: copy.colours.group,
    section: S.appearance,
    flat: true,
    // A page section's background is one control with its picture (`sectionBackground`), so the
    // editor leaves the plain colour box out.
    objectFields: Object.fromEntries(
      keys.map((k) => [
        k,
        k === 'background' && BLOCKS_PAGE_SECTIONS.includes(type)
          ? { ...colour(copy.colours[k]), box: 'background' as const }
          : colour(copy.colours[k]),
      ]),
    ),
  } as const
}
export const coloursDefault = (type: BlocksThemeSection): Record<string, string> =>
  Object.fromEntries((BLOCK_COLOUR_KEYS[type] ?? []).map((k) => [k, '']))

/** Padding per side, sliders in px, the panel's last section. */
const paddingField = {
  type: 'object',
  label: f.padding,
  section: S.padding,
  flat: true,
  objectFields: {
    top: px(f.top),
    bottom: px(f.bottom),
    left: px(f.left),
    right: px(f.right),
  },
} as const
const PADDING_DEFAULT = { top: 0, bottom: 0, left: 0, right: 0 }

/** A leaf block's Layout: width, (max width for words) and alignment. */
export const leafLayout = (withMax: boolean) => ({
  width: inSection(
    S.layout,
    segments(f.width, [
      ['fit', f.fit],
      ['fill', f.fill],
    ]),
  ),
  ...(withMax
    ? {
        maxWidth: inSection(
          S.layout,
          segments(f.textWidth, [
            ['narrow', f.narrow],
            ['normal', f.normal],
            ['none', f.none],
          ]),
        ),
      }
    : {}),
  alignment: inSection(
    S.layout,
    segments(f.alignment, [
      ['left', f.left],
      ['center', f.center],
      ['right', f.right],
    ]),
  ),
})
export const leafDefaults = (withMax: boolean) => ({
  width: 'fit',
  ...(withMax ? { maxWidth: 'none' } : {}),
  alignment: 'left',
})

type Render = (props: Record<string, unknown> & { puck?: PuckProp }) => React.ReactNode
export type PuckProp = { metadata?: unknown; isEditing?: boolean }

type Shape = {
  /** Content and Layout (and Typography) settings, before Appearance. */
  fields: Record<string, unknown>
  /** Settings after Appearance (a group's Borders and Block link). */
  after?: Record<string, unknown>
  /** Padding per side as the last section (every block but the footer). */
  padding?: boolean
}

/**
 * A block config; the canvas and Layers know it by its label. The right panel follows Shopify
 * Horizon: Content, Layout, (Typography), Appearance with the colour pickers, then Padding. A
 * leaf block's Layout, Padding and colours go on the box `leafBox` gives it (none at all when
 * nothing is set, so it draws as before). Groups and the footer apply their own (`own`).
 */
export const block = (
  type: BlocksThemeSection,
  shape: Shape,
  defaultProps: Record<string, unknown>,
  render: Render,
  extra: Partial<ComponentConfig> = {},
  own = false,
): ComponentConfig =>
  ({
    label: labels[type],
    fields: {
      ...shape.fields,
      colours: coloursField(type),
      ...shape.after,
      ...(shape.padding === false ? {} : { padding: paddingField }),
    } as Fields,
    defaultProps: {
      ...defaultProps,
      colours: coloursDefault(type),
      ...(shape.padding === false ? {} : { padding: PADDING_DEFAULT }),
    },
    render: own
      ? render
      : (props: Parameters<Render>[0]) => {
          const { real, style } = leafBox(props as LeafBoxProps)
          const node = render(props)
          if (real)
            return (
              <div data-block-id={props.id as string} style={style}>
                {node}
              </div>
            )
          return Object.keys(style).length > 0 ? <div style={style}>{node}</div> : node
        },
    ...extra,
  }) as ComponentConfig

/** In the theme editor: Puck's own canvas, or the store page in Customize's frame. */
export const isEditing = (puck: PuckProp | undefined) =>
  puck?.isEditing === true || (puck?.metadata as SectionMetadata | undefined)?.designMode === true

/** A block's id on the store page in Customize's frame only; shoppers' markup stays without it. */
export const designId = (puck: PuckProp | undefined, id: unknown): string | undefined =>
  (puck?.metadata as SectionMetadata | undefined)?.designMode === true && typeof id === 'string'
    ? id
    : undefined

export const GROUP_DEFAULTS = {
  content: [],
  direction: 'column',
  align: 'stretch',
  justify: 'start',
  gap: 16,
  wrap: false,
  stackOnPhone: true,
  width: 'fit',
  mobileWidth: 'fit',
  height: 'fit',
  maxWidth: 0,
  borderStyle: 'none',
  borderWidth: 1,
  radius: '',
  link: '',
}

export const L = (field: object) => inSection(S.layout, field)
export const C = (field: object) => inSection(S.content, field)

/** The Group block's Layout settings; a section group (the Footer) uses the very same ones. */
export const groupLayoutFields = () => ({
  direction: L(
    segments(f.direction, [
      ['column', f.column],
      ['row', f.row],
    ]),
  ),
  align: L(
    segments(f.align, [
      ['start', f.left],
      ['center', f.center],
      ['end', f.right],
      ['stretch', f.stretch],
    ]),
  ),
  justify: L(
    choice(f.justify, [
      ['start', f.start],
      ['center', f.center],
      ['end', f.end],
      ['between', f.between],
    ]),
  ),
  gap: L(px(f.gap)),
  wrap: L(yesNo(f.wrap)),
  stackOnPhone: L(yesNo(f.stackOnPhone)),
  // Added later, off unless chosen (no default), so a group saved before them draws the same.
  separator: L(
    segments(f.separator, [
      ['none', f.none],
      ['dot', f.dot],
      ['line', f.line],
      ['cells', f.cells],
    ]),
  ),
  scrollOnPhone: L(yesNo(f.scrollOnPhone)),
})

/** The same effects as the older sections' (`section-settings.ts`). */
const ENTRANCE_FIELD = {
  ...choice(f.entrance, [
    ['none', f.none],
    ['fade', f.fade],
    ['slide-up', f.slideUp],
    ['zoom', f.zoom],
  ]),
  box: 'animation',
} as const

/** A section's own settings: under Content (before Layout) and under Size. */
type SectionExtra = {
  content?: Record<string, unknown>
  size?: Record<string, unknown>
  /**
   * Off for a section that sits at the top of its page (the header, a page's main section): the
   * entrance only plays for a section that starts below the fold, so it would do nothing.
   */
  animation?: boolean
  /**
   * Off for the kit's section, which has its own picture and colour scheme. `main`: the picture is
   * what the section is about (a hero), so one picked in the Media panel goes into it.
   */
  background?: boolean | 'main'
}

/** Shown per setting by the plain editor; Customize draws one control for each `box`. */
const sectionBackground = (main: boolean) => ({
  backgroundImage: {
    ...inSection(S.appearance, imageField(f.backgroundImage)),
    box: 'background',
    ...(main ? { mainPicture: true } : {}),
  },
  overlay: { ...inSection(S.appearance, px(f.overlay, 90)), box: 'background' },
})

/**
 * A section that works like a group (`BlocksSectionGroup`): its slot, the Group block's Layout,
 * Size → Content width, the background picture under Appearance, the entrance animation, then top
 * and bottom padding. The picture and the animation have no default: a section saved before them
 * draws the same.
 */
export const sectionGroupShape = (extra: SectionExtra = {}) => ({
  fields: {
    content: slot,
    ...extra.content,
    ...groupLayoutFields(),
    contentWidth: inSection(
      S.size,
      segments(f.contentWidth, [
        ['page', f.page],
        ['wide', f.wide],
        ['full', f.full],
      ]),
    ),
    ...extra.size,
    ...(extra.background === false ? {} : sectionBackground(extra.background === 'main')),
  },
  after: {
    ...(extra.animation === false
      ? {}
      : { entranceAnimation: inSection(S.appearance, ENTRANCE_FIELD) }),
    paddingTop: { ...inSection(S.padding, px(f.paddingTop, 240)), box: 'padding' },
    paddingBottom: { ...inSection(S.padding, px(f.paddingBottom, 240)), box: 'padding' },
    // No default: a section without it draws exactly as before.
    customCss: { ...CUSTOM_CSS_FIELD, box: 'css' },
  },
})

/** A section group's defaults: a page-width column, as the footer always drew. */
export const SECTION_GROUP_DEFAULTS = {
  direction: 'column',
  align: 'stretch',
  justify: 'start',
  gap: 40,
  wrap: false,
  stackOnPhone: true,
  contentWidth: 'page',
  paddingTop: 64,
  paddingBottom: 48,
}
