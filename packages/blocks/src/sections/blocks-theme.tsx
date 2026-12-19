import type { ComponentConfig } from '@puckeditor/core'
import { schemeField } from '../components/blocks-kit/scheme'
import BlocksButton, { type BlocksButtonProps } from '../components/blocks-theme/blocks-button'
import BlocksFooterFrame, {
  type BlocksFooterProps,
} from '../components/blocks-theme/blocks-footer-frame'
import BlocksGroup, { type BlocksGroupProps } from '../components/blocks-theme/blocks-group'
import BlocksHeading, { type BlocksHeadingProps } from '../components/blocks-theme/blocks-heading'
import type { BlocksBrand } from '../components/blocks-theme/blocks-logo'
import type { BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import BlocksText, { type BlocksTextProps } from '../components/blocks-theme/blocks-text'
import BkSeparator from '../components/blocks-theme/ui/bk-separator'
import { blocksThemeContent as copy } from '../data/blocks-theme'
import { blocksKitSections } from './blocks-kit'
import { blocksBrowseSections } from './blocks-theme-browse'
import { blocksCartSections } from './blocks-theme-cart'
import { blocksChromeLeaves } from './blocks-theme-chrome'
import {
  type BlocksProductsLoader,
  blocksCommerceLeaves,
  type CollectionListLoader,
  type RecentlyViewedLoader,
} from './blocks-theme-commerce'
import { blocksContentSections } from './blocks-theme-content'
import {
  type BlocksThemeSection,
  block,
  C,
  choice,
  f,
  GROUP_DEFAULTS,
  groupLayoutFields,
  HEADING_LEVELS,
  inSection,
  leafDefaults,
  leafLayout,
  preset,
  px,
  S,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  showOnField,
  slot,
  yesNo,
} from './blocks-theme-fields'
import { blocksExtraLeaves } from './blocks-theme-leaves'
import { blocksMediaLeaves } from './blocks-theme-media'
import { blocksPageSections } from './blocks-theme-page'
import { blocksStoreSections } from './blocks-theme-page-store'
import { blocksProductSections } from './blocks-theme-product'
import { blocksSearchSections } from './blocks-theme-search'
import { inlineRichtext, inlineText, type RichtextExtensions } from './inline-fields'
import type { CollectionLoader, SingleProductLoader } from './library'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme, BlocksFooter, BlocksGroup, group and block system
 * WHAT:  The Blocks theme's sections as nested groups and small blocks (Shopify Horizon's way):
 *        the Footer holds groups (flex rows or columns, nestable to any depth, in Puck slots) and
 *        leaf blocks (Heading, Text, Button, Menu, Logo, Social icons, Email signup, Copyright,
 *        Payment icons, Divider). Every one reads only the theme's tokens, so Theme settings →
 *        Blocks style restyles all of them. Generic: a later Header or Hero is the same pieces.
 * WHY:   Layers mirrors the page (each group and block is its own row) and the merchant can
 *        move, add and remove any of them; the old sections were fixed layouts with lists.
 * WHERE: `../puck-config.tsx` registers them; the `blocks` theme pack (`../section-categories.ts`)
 *        offers them only in a theme made from "Blocks"; the starter footer is
 *        `blocksFooterSection` in `@commerce/core/theme`, whose defaults match the ones here.
 */

export {
  BLOCKS_IN_GROUPS,
  BLOCKS_PAGE_SECTIONS,
  BLOCKS_THEME_SECTIONS,
  type BlocksThemeProps,
  type BlocksThemeSection,
  coloursDefault,
  coloursField,
  GROUP_DEFAULTS,
} from './blocks-theme-fields'

/** One menu's links for a Menu block; null when the store has no menu with that handle. */
export type BlocksMenuLoader = (handle: string) => Promise<BlocksMenuLinks | null>
/** The store's policy pages (and Cookie settings), for a Menu block that lists them. */
export type BlocksPoliciesLoader = () => Promise<BlocksMenuLinks | null>
/** The store's name and logo, for the Logo and Copyright blocks. */
export type BlocksBrandLoader = () => Promise<BlocksBrand | null>

type Options = {
  loadMenu?: BlocksMenuLoader | undefined
  loadBrand?: BlocksBrandLoader | undefined
  loadPolicies?: BlocksPoliciesLoader | undefined
  richtextExtensions?: RichtextExtensions | undefined
  /** Products for the Product grid (a collection's, or the newest). */
  loadProducts?: BlocksProductsLoader | undefined
  /** One product for the Product card. */
  loadProduct?: SingleProductLoader | undefined
  /** Collections by handle, for the Collection card. */
  loadCollections?: CollectionLoader | undefined
  /** Every collection, for a Collection card with none chosen. */
  loadCollectionList?: CollectionListLoader | undefined
  /** The shopper's recently viewed products, for a Product grid showing them. */
  loadRecentlyViewed?: RecentlyViewedLoader | undefined
}

/** The Blocks theme's footer, groups and blocks, as Puck components. */
export function blocksThemeSections(
  options: Options = {},
): Record<BlocksThemeSection, ComponentConfig> {
  const leaves: Record<string, ComponentConfig> = {
    BlocksFooter: block(
      'BlocksFooter',
      { ...sectionGroupShape(), padding: false },
      { content: [], ...SECTION_GROUP_DEFAULTS },
      ({ puck: _puck, ...p }) => <BlocksFooterFrame {...(p as unknown as BlocksFooterProps)} />,
      {},
      true,
    ),

    BlocksGroup: block(
      'BlocksGroup',
      {
        fields: {
          content: slot,
          ...groupLayoutFields(),
          width: inSection(
            S.size,
            segments(f.width, [
              ['fit', f.fit],
              ['fill', f.fill],
            ]),
          ),
          mobileWidth: inSection(
            S.size,
            segments(f.mobileWidth, [
              ['fit', f.fit],
              ['fill', f.fill],
            ]),
          ),
          height: inSection(
            S.size,
            segments(f.height, [
              ['fit', f.fit],
              ['fill', f.fill],
            ]),
          ),
          maxWidth: inSection(S.size, px(f.maxWidth, 2400)),
          // Added later with no default, as Frosted below.
          keepWidth: inSection(S.size, yesNo(f.keepWidth)),
          phonePadding: inSection(S.size, px(f.phonePadding)),
          phoneSidePadding: inSection(S.size, px(f.phoneSidePadding)),
          phoneBottomPadding: inSection(S.size, px(f.phoneBottomPadding)),
          phoneGap: inSection(S.size, px(f.phoneGap, 96)),
          phoneCenter: inSection(S.size, yesNo(f.phoneCenter)),
          phoneWide: inSection(S.size, yesNo(f.phoneWide)),
          showOn: inSection(S.size, showOnField()),
        },
        after: {
          borderStyle: inSection(
            S.borders,
            segments(f.borderStyle, [
              ['none', f.none],
              ['solid', f.solid],
            ]),
          ),
          borderWidth: inSection(S.borders, {
            ...px(f.borderWidth, 16),
            visibleIf: { field: 'borderStyle', is: 'solid' },
          }),
          radius: inSection(S.borders, { type: 'text', label: f.radius }),
          // Added later with no default: a group saved before it draws the same.
          scheme: inSection(S.appearance, schemeField()),
          surface: inSection(
            S.appearance,
            choice(f.surface, [
              ['none', f.none],
              ['card', f.card],
              ['panel', f.panel],
              ['banner', f.bannerSurface],
              ['row', f.rowSurface],
              ['button', f.buttonSurface],
            ]),
          ),
          glow: inSection(
            S.appearance,
            choice(f.groupGlow, [
              ['none', f.none],
              ['left', f.fromLeft],
              ['right', f.fromRight],
              ['top', f.fromTop],
            ]),
          ),
          frosted: inSection(S.appearance, yesNo(f.frosted)),
          stripe: inSection(S.borders, yesNo(f.stripe)),
          mark: inSection(S.appearance, { type: 'text', label: f.mark }),
          beam: inSection(S.borders, yesNo(f.beam)),
          link: inSection(S.link, { type: 'text', label: f.blockLink }),
          newTab: inSection(S.link, yesNo(f.newTab)),
          hover: inSection(
            S.link,
            segments(f.hover, [
              ['none', f.none],
              ['lift', f.lift],
              ['raise', f.raise],
              ['underline', f.underline],
            ]),
          ),
        },
      },
      GROUP_DEFAULTS,
      ({ puck: _puck, ...p }) => <BlocksGroup {...(p as unknown as BlocksGroupProps)} />,
      {},
      true,
    ),

    BlocksHeading: block(
      'BlocksHeading',
      {
        fields: {
          text: C(inlineText(f.text)),
          ...leafLayout(true),
          size: preset(),
          // Added later with no default: the tag follows the preset until one is chosen.
          level: inSection(S.typography, choice(f.level, HEADING_LEVELS)),
          // Added later with no default: a heading saved before it keeps its preset's type.
          look: inSection(
            S.typography,
            segments(f.headingLook, [
              ['normal', f.normal],
              ['tight', f.tight],
              ['tightLarge', f.tightLarge],
              ['tightSmall', f.tightSmall],
              ['tightWide', f.tightWide],
              ['tightStage', f.tightStage],
              ['cardName', f.cardName],
            ]),
          ),
          caps: inSection(S.layout, yesNo(f.caps)),
          big: inSection(S.layout, yesNo(f.big)),
        },
      },
      { text: copy.defaults.heading, ...leafDefaults(true), size: 'h3' },
      ({ puck: _puck, ...p }) => <BlocksHeading {...(p as unknown as BlocksHeadingProps)} />,
    ),

    BlocksText: block(
      'BlocksText',
      {
        fields: {
          body: C(inlineRichtext(f.body)),
          ...leafLayout(true),
          preset: preset(),
          // Added later with no default: a Text saved before it stays soft (muted).
          tone: inSection(
            S.typography,
            segments(f.tone, [
              ['muted', f.soft],
              ['full', f.full],
              ['accent', f.accent],
              ['tint', f.tint],
              ['faint', f.faint],
            ]),
          ),
          look: inSection(
            S.typography,
            segments(f.textLook, [
              ['normal', f.normal],
              ['compact', f.compact],
              ['small', f.smallPrint],
              ['lead', f.lead],
              ['reading', f.reading],
              ['page', f.pageText],
              ['story', f.story],
              ['caption', f.caption],
              ['eyebrow', f.eyebrow],
              ['overline', f.overline],
              ['kicker', f.kicker],
              ['label', f.labelLook],
              ['ticker', f.ticker],
              ['tickerPlain', f.tickerPlain],
              ['cardTitle', f.cardTitle],
              ['cardText', f.cardText],
              ['itemTitle', f.itemTitle],
              ['columnTitle', f.columnTitle],
            ]),
          ),
          dot: inSection(S.typography, yesNo(f.textDot)),
        },
      },
      { body: copy.defaults.text, ...leafDefaults(true), preset: 'p' },
      ({ id, body, preset: type, tone, look, dot }) => (
        <BlocksText
          id={id as string}
          body={body as string}
          preset={type as 'p'}
          tone={tone as BlocksTextProps['tone']}
          look={look as BlocksTextProps['look']}
          dot={dot === true}
        />
      ),
    ),

    BlocksButton: block(
      'BlocksButton',
      {
        fields: {
          label: C(inlineText(f.label)),
          href: C({ type: 'text', label: f.link }),
          newTab: C(yesNo(f.newTab)),
          variant: C(
            segments(f.style, [
              ['default', f.default],
              ['outline', f.outline],
              ['link', f.linkStyle],
              ['dark', f.dark],
              ['line', f.darkOutline],
              ['raised', f.raised],
              ['quiet', f.quiet],
              ['bar', f.wideBar],
              ['clear', f.tallOutline],
            ]),
          ),
          size: inSection(
            S.layout,
            segments(f.buttonSize, [
              ['default', f.medium],
              ['large', f.large],
            ]),
          ),
          caps: inSection(S.layout, yesNo(f.caps)),
          // Added later with no default: a button saved before it keeps its own width.
          full: inSection(S.layout, yesNo(f.fullWidth)),
          phoneFull: inSection(S.layout, yesNo(f.phoneFull)),
          glow: inSection(S.layout, yesNo(f.glow)),
          ...leafLayout(false),
        },
      },
      {
        label: copy.defaults.button,
        href: '/collections/all',
        variant: 'default',
        size: 'default',
        caps: false,
        phoneFull: false,
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => <BlocksButton {...(p as unknown as BlocksButtonProps)} />,
    ),

    BlocksDivider: block(
      'BlocksDivider',
      {
        fields: {
          style: C(
            segments(f.line, [
              ['solid', f.solid],
              ['dashed', f.dashed],
            ]),
          ),
          bleed: C(yesNo(f.bleed)),
          // Added later with no default: a line saved before it keeps its colour.
          strong: C(yesNo(f.strongLine)),
          ...leafLayout(false),
        },
      },
      { style: 'solid', ...leafDefaults(false) },
      ({ id, style, bleed, strong }) => (
        <BkSeparator
          blockId={id as string}
          variant={style === 'dashed' ? 'dashed' : 'solid'}
          bleed={bleed === true}
          strong={strong === true}
        />
      ),
    ),
  }
  Object.assign(
    leaves,
    blocksChromeLeaves(options),
    blocksExtraLeaves(options),
    blocksCommerceLeaves(options),
    blocksMediaLeaves(),
  )
  // The listing blocks the collection and search pages share.
  const browse = blocksBrowseSections(leaves)
  return {
    ...leaves,
    ...blocksPageSections(leaves),
    ...blocksStoreSections(leaves),
    ...blocksProductSections(leaves),
    ...browse,
    ...blocksCartSections(leaves),
    ...blocksSearchSections({ ...leaves, ...browse }),
    // The kit's configs give the content sections' Carousel, Accordion … their defaults.
    ...blocksContentSections({
      ...leaves,
      ...(blocksKitSections() as Record<string, ComponentConfig>),
    }),
  } as Record<BlocksThemeSection, ComponentConfig>
}
