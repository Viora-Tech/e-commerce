import type { ComponentConfig } from '@puckeditor/core'
import BlocksButton, { type BlocksButtonProps } from '../components/blocks-theme/blocks-button'
import BlocksCopyright from '../components/blocks-theme/blocks-copyright'
import BlocksEmailSignup from '../components/blocks-theme/blocks-email-signup'
import BlocksFooterFrame, {
  type BlocksFooterProps,
} from '../components/blocks-theme/blocks-footer-frame'
import BlocksGroup, { type BlocksGroupProps } from '../components/blocks-theme/blocks-group'
import BlocksHeading, { type BlocksHeadingProps } from '../components/blocks-theme/blocks-heading'
import BlocksLogo, { type BlocksBrand } from '../components/blocks-theme/blocks-logo'
import BlocksMenu, { type BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import BlocksPaymentIcons, {
  type BlocksPaymentIconsProps,
} from '../components/blocks-theme/blocks-payment-icons'
import BlocksSocialIcons, {
  type BlocksSocialIconsProps,
} from '../components/blocks-theme/blocks-social-icons'
import BlocksText, { type BlocksTextProps } from '../components/blocks-theme/blocks-text'
import BkSeparator from '../components/blocks-theme/ui/bk-separator'
import { blocksThemeContent as copy } from '../data/blocks-theme'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import { blocksKitSections } from './blocks-kit'
import { blocksBrowseSections } from './blocks-theme-browse'
import { blocksCartSections } from './blocks-theme-cart'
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
  inSection,
  isEditing,
  leafDefaults,
  leafLayout,
  preset,
  px,
  S,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  slot,
  yesNo,
} from './blocks-theme-fields'
import { blocksExtraLeaves, menuResolver } from './blocks-theme-leaves'
import { blocksMediaLeaves } from './blocks-theme-media'
import { blocksPageSections } from './blocks-theme-page'
import { blocksStoreSections } from './blocks-theme-page-store'
import { blocksProductSections } from './blocks-theme-product'
import { blocksSearchSections } from './blocks-theme-search'
import type { SectionMetadata } from './dynamic'
import { imageField } from './framed'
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
/** The store's name and logo, for the Logo and Copyright blocks. */
export type BlocksBrandLoader = () => Promise<BlocksBrand | null>

type Options = {
  loadMenu?: BlocksMenuLoader | undefined
  loadBrand?: BlocksBrandLoader | undefined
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

/** The store's name and logo once per render (Logo and Copyright share it). */
const brandOf = (load: BlocksBrandLoader | undefined) => {
  let pending: Promise<BlocksBrand | null> | null = null
  return async () => {
    pending ??= load ? load().catch(() => null) : Promise.resolve(null)
    return pending
  }
}

/** The Blocks theme's footer, groups and blocks, as Puck components. */
export function blocksThemeSections(
  options: Options = {},
): Record<BlocksThemeSection, ComponentConfig> {
  const brand = brandOf(options.loadBrand)
  const withBrand = async ({ props }: { props: Record<string, unknown> }) => ({
    props: { ...props, resolved: await brand() },
    readOnly: { resolved: true },
  })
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
          phoneGap: inSection(S.size, px(f.phoneGap, 96)),
          phoneCenter: inSection(S.size, yesNo(f.phoneCenter)),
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
          frosted: inSection(S.appearance, yesNo(f.frosted)),
          stripe: inSection(S.borders, yesNo(f.stripe)),
          beam: inSection(S.borders, yesNo(f.beam)),
          link: inSection(S.link, { type: 'text', label: f.blockLink }),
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
              ['caption', f.caption],
              ['eyebrow', f.eyebrow],
              ['overline', f.overline],
              ['label', f.labelLook],
            ]),
          ),
        },
      },
      { body: copy.defaults.text, ...leafDefaults(true), preset: 'p' },
      ({ id, body, preset: type, tone, look }) => (
        <BlocksText
          id={id as string}
          body={body as string}
          preset={type as 'p'}
          tone={tone as BlocksTextProps['tone']}
          look={look as BlocksTextProps['look']}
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

    BlocksMenu: block(
      'BlocksMenu',
      {
        fields: {
          menu: C({ type: 'text', label: f.menu, menuPicker: true }),
          heading: C(inlineText(f.heading)),
          layout: C(
            segments(sc.fields.menuLayout, [
              ['column', f.column],
              ['row', f.row],
            ]),
          ),
          hideOnPhone: C(yesNo(sc.fields.hideOnPhone)),
          ...leafLayout(false),
        },
      },
      { menu: '', heading: '', layout: 'column', hideOnPhone: false, ...leafDefaults(false) },
      ({ puck, id, heading, resolved, layout, hideOnPhone }) => (
        <BlocksMenu
          id={id as string}
          heading={heading as string}
          resolved={resolved as BlocksMenuLinks | null}
          editing={isEditing(puck)}
          layout={layout === 'row' ? 'row' : 'column'}
          hideOnPhone={hideOnPhone === true}
        />
      ),
      { resolveData: menuResolver(options.loadMenu) },
    ),

    BlocksLogo: block(
      'BlocksLogo',
      {
        fields: {
          image: C(imageField(f.image)),
          logoWidth: C(px(f.logoWidth, 400)),
          ...leafLayout(false),
        },
      },
      { image: { url: '', alt: '' }, logoWidth: 140, ...leafDefaults(false) },
      ({ id, image, logoWidth, resolved }) => (
        <BlocksLogo
          id={id as string}
          image={image as { url: string; alt: string }}
          width={logoWidth as number}
          resolved={resolved as BlocksBrand | null}
        />
      ),
      { resolveData: withBrand },
    ),

    BlocksSocialIcons: block(
      'BlocksSocialIcons',
      {
        fields: {
          links: C({
            type: 'array',
            label: f.links,
            getItemSummary: (l: { platform?: string }) =>
              copy.socialNames[l.platform as keyof typeof copy.socialNames] ?? f.platform,
            defaultItemProps: { platform: 'instagram', url: '' },
            // A new link in Layers takes a platform not used yet, not a second Instagram.
            uniqueBy: 'platform',
            arrayFields: {
              platform: choice(f.platform, Object.entries(copy.socialNames)),
              url: { type: 'text', label: f.url },
            },
          }),
          circles: inSection(S.layout, yesNo(f.circles)),
          ...leafLayout(false),
        },
      },
      {
        links: [
          { platform: 'instagram', url: '' },
          { platform: 'youtube', url: '' },
          { platform: 'whatsapp', url: '' },
        ],
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => (
        <BlocksSocialIcons {...(p as unknown as BlocksSocialIconsProps)} />
      ),
    ),

    BlocksEmailSignup: block(
      'BlocksEmailSignup',
      {
        fields: {
          heading: C(inlineText(f.heading)),
          placeholder: C({ type: 'text', label: f.placeholder }),
          button: C(inlineText(f.button)),
          ...leafLayout(false),
        },
      },
      {
        heading: '',
        placeholder: copy.defaults.placeholder,
        button: copy.defaults.join,
        ...leafDefaults(false),
      },
      ({ puck, id, heading, placeholder, button }) => (
        <BlocksEmailSignup
          id={id as string}
          heading={heading as string}
          placeholder={placeholder as string}
          button={button as string}
          action={(puck?.metadata as SectionMetadata | undefined)?.newsletterAction}
        />
      ),
    ),

    BlocksCopyright: block(
      'BlocksCopyright',
      { fields: { text: C({ type: 'text', label: f.copyright }), ...leafLayout(false) } },
      { text: copy.defaults.copyright, ...leafDefaults(false) },
      ({ id, text, resolved }) => (
        <BlocksCopyright
          id={id as string}
          text={text as string}
          resolved={resolved as BlocksBrand | null}
        />
      ),
      { resolveData: withBrand },
    ),

    BlocksPaymentIcons: block(
      'BlocksPaymentIcons',
      {
        fields: {
          methods: C({
            type: 'array',
            label: f.methods,
            getItemSummary: (m: { label?: string }) => m.label || f.method,
            defaultItemProps: { label: '' },
            arrayFields: { label: { type: 'text', label: f.method } },
          }),
          ...leafLayout(false),
        },
      },
      {
        methods: [
          { label: 'UPI' },
          { label: 'RuPay' },
          { label: 'Visa' },
          { label: 'Mastercard' },
          { label: 'COD' },
        ],
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => (
        <BlocksPaymentIcons {...(p as unknown as BlocksPaymentIconsProps)} />
      ),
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
          ...leafLayout(false),
        },
      },
      { style: 'solid', ...leafDefaults(false) },
      ({ id, style }) => (
        <BkSeparator blockId={id as string} variant={style === 'dashed' ? 'dashed' : 'solid'} />
      ),
    ),
  }
  Object.assign(
    leaves,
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
