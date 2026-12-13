import type { ComponentConfig, Fields } from '@puckeditor/core'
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
import BlocksText from '../components/blocks-theme/blocks-text'
import {
  BLOCK_COLOUR_KEYS,
  type BlockColours,
  colourVars,
} from '../components/blocks-theme/blocks-theme-styles'
import BkSeparator from '../components/blocks-theme/ui/bk-separator'
import { blocksThemeContent as copy } from '../data/blocks-theme'
import type { SectionMetadata } from './dynamic'
import { imageField } from './framed'
import { inlineRichtextLong, inlineText, type RichtextExtensions } from './inline-fields'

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

export const BLOCKS_THEME_SECTIONS = [
  'BlocksFooter',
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
] as const
export type BlocksThemeSection = (typeof BLOCKS_THEME_SECTIONS)[number]
export type BlocksThemeProps = Record<BlocksThemeSection, Record<string, unknown>>

/** What a group (and the footer) takes: every block and group, never another footer. */
export const BLOCKS_IN_GROUPS: string[] = BLOCKS_THEME_SECTIONS.filter((t) => t !== 'BlocksFooter')

/** One menu's links for a Menu block; null when the store has no menu with that handle. */
export type BlocksMenuLoader = (handle: string) => Promise<BlocksMenuLinks | null>
/** The store's name and logo, for the Logo and Copyright blocks. */
export type BlocksBrandLoader = () => Promise<BlocksBrand | null>

type Options = {
  loadMenu?: BlocksMenuLoader | undefined
  loadBrand?: BlocksBrandLoader | undefined
  richtextExtensions?: RichtextExtensions | undefined
}

const f = copy.fields
const labels = copy.labels

const slot = { type: 'slot', label: f.content, allow: BLOCKS_IN_GROUPS } as const
const px = (label: string, max = 200) => ({ type: 'number', label, min: 0, max }) as const
const yesNo = (label: string) =>
  ({
    type: 'radio',
    label,
    options: [
      { label: f.yes, value: true },
      { label: f.no, value: false },
    ],
  }) as const
const choice = (label: string, options: [string, string][]) =>
  ({
    type: 'select',
    label,
    options: options.map(([value, text]) => ({ label: text, value })),
  }) as const

/** A colour override: the colour picker, empty = the theme's colour. */
const colour = (label: string) => ({ type: 'text', label, colourPicker: true }) as const

/** A block's "Colours" settings (last in its panel) and their empty defaults. */
export function coloursField(type: BlocksThemeSection) {
  const keys = BLOCK_COLOUR_KEYS[type] ?? []
  return {
    type: 'object',
    label: copy.colours.group,
    objectFields: Object.fromEntries(keys.map((k) => [k, colour(copy.colours[k])])),
  } as const
}
export const coloursDefault = (type: BlocksThemeSection): Record<string, string> =>
  Object.fromEntries((BLOCK_COLOUR_KEYS[type] ?? []).map((k) => [k, '']))

type Render = (props: Record<string, unknown> & { puck?: PuckProp }) => React.ReactNode
type PuckProp = { metadata?: unknown; isEditing?: boolean }

/**
 * A block config; the canvas and Layers know it by its label. Every block ends with its Colours
 * settings; a leaf block's overrides are set as theme tokens on a box with no layout of its own
 * (`display: contents`), so the block and everything in it repaint. Groups and the footer set
 * them on their own root (`own`).
 */
const block = (
  type: BlocksThemeSection,
  fields: Record<string, unknown>,
  defaultProps: Record<string, unknown>,
  render: Render,
  extra: Partial<ComponentConfig> = {},
  own = false,
): ComponentConfig =>
  ({
    label: labels[type],
    fields: { ...fields, colours: coloursField(type) } as Fields,
    defaultProps: { ...defaultProps, colours: coloursDefault(type) },
    render: own
      ? render
      : (props: Parameters<Render>[0]) => {
          const vars = colourVars(props.colours as BlockColours | undefined)
          const node = render(props)
          return Object.keys(vars).length > 0 ? (
            <div style={{ display: 'contents', ...vars }}>{node}</div>
          ) : (
            node
          )
        },
    ...extra,
  }) as ComponentConfig

/** In the theme editor: Puck's own canvas, or the store page in Customize's frame. */
const isEditing = (puck: PuckProp | undefined) =>
  puck?.isEditing === true || (puck?.metadata as SectionMetadata | undefined)?.designMode === true

/** The store's name and logo once per render (Logo and Copyright share it). */
const brandOf = (load: BlocksBrandLoader | undefined) => {
  let pending: Promise<BlocksBrand | null> | null = null
  return async () => {
    pending ??= load ? load().catch(() => null) : Promise.resolve(null)
    return pending
  }
}

export const GROUP_DEFAULTS = {
  content: [],
  direction: 'column',
  gap: 16,
  align: 'stretch',
  justify: 'start',
  wrap: false,
  padding: 0,
  stackOnPhone: true,
  grow: false,
  maxWidth: 0,
  radius: '',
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
  return {
    BlocksFooter: block(
      'BlocksFooter',
      {
        content: slot,
        paddingTop: px(f.paddingTop, 240),
        paddingBottom: px(f.paddingBottom, 240),
        gap: px(f.gap),
      },
      { content: [], paddingTop: 64, paddingBottom: 48, gap: 40 },
      ({ puck: _puck, ...p }) => <BlocksFooterFrame {...(p as unknown as BlocksFooterProps)} />,
      {},
      true,
    ),

    BlocksGroup: block(
      'BlocksGroup',
      {
        content: slot,
        direction: {
          type: 'radio',
          label: f.direction,
          options: [
            { label: f.row, value: 'row' },
            { label: f.column, value: 'column' },
          ],
        },
        gap: px(f.gap),
        align: choice(f.align, [
          ['start', f.start],
          ['center', f.center],
          ['end', f.end],
          ['stretch', f.stretch],
        ]),
        justify: choice(f.justify, [
          ['start', f.start],
          ['center', f.center],
          ['end', f.end],
          ['between', f.between],
        ]),
        wrap: yesNo(f.wrap),
        padding: px(f.padding),
        stackOnPhone: yesNo(f.stackOnPhone),
        grow: yesNo(f.grow),
        maxWidth: px(f.maxWidth, 2400),
        radius: { type: 'text', label: f.radius },
      },
      GROUP_DEFAULTS,
      ({ puck: _puck, ...p }) => <BlocksGroup {...(p as unknown as BlocksGroupProps)} />,
      {},
      true,
    ),

    BlocksHeading: block(
      'BlocksHeading',
      {
        text: inlineText(f.text),
        size: choice(f.size, [
          ['h1', 'H1'],
          ['h2', 'H2'],
          ['h3', 'H3'],
        ]),
      },
      { text: copy.defaults.heading, size: 'h3' },
      ({ puck: _puck, ...p }) => <BlocksHeading {...(p as unknown as BlocksHeadingProps)} />,
    ),

    BlocksText: block(
      'BlocksText',
      { body: inlineRichtextLong(f.body, options.richtextExtensions) },
      { body: copy.defaults.text },
      ({ id, body }) => <BlocksText id={id as string} body={body as string} />,
    ),

    BlocksButton: block(
      'BlocksButton',
      {
        label: inlineText(f.label),
        href: { type: 'text', label: f.link },
        variant: choice(f.style, [
          ['default', f.default],
          ['outline', f.outline],
          ['link', f.linkStyle],
        ]),
      },
      { label: copy.defaults.button, href: '/collections/all', variant: 'default' },
      ({ puck: _puck, ...p }) => <BlocksButton {...(p as unknown as BlocksButtonProps)} />,
    ),

    BlocksMenu: block(
      'BlocksMenu',
      {
        menu: { type: 'text', label: f.menu, menuPicker: true },
        heading: inlineText(f.heading),
      },
      { menu: '', heading: '' },
      ({ puck, id, heading, resolved }) => (
        <BlocksMenu
          id={id as string}
          heading={heading as string}
          resolved={resolved as BlocksMenuLinks | null}
          editing={isEditing(puck)}
        />
      ),
      {
        resolveData: async ({ props }) => {
          const handle = typeof props.menu === 'string' ? props.menu.trim() : ''
          const resolved = handle && options.loadMenu ? await options.loadMenu(handle) : null
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),

    BlocksLogo: block(
      'BlocksLogo',
      { image: imageField(f.image), width: px(f.width, 400) },
      { image: { url: '', alt: '' }, width: 140 },
      ({ id, image, width, resolved }) => (
        <BlocksLogo
          id={id as string}
          image={image as { url: string; alt: string }}
          width={width as number}
          resolved={resolved as BlocksBrand | null}
        />
      ),
      { resolveData: withBrand },
    ),

    BlocksSocialIcons: block(
      'BlocksSocialIcons',
      {
        links: {
          type: 'array',
          label: f.links,
          getItemSummary: (l: { platform?: string }) =>
            copy.socialNames[l.platform as keyof typeof copy.socialNames] ?? f.platform,
          defaultItemProps: { platform: 'instagram', url: '' },
          arrayFields: {
            platform: choice(f.platform, Object.entries(copy.socialNames)),
            url: { type: 'text', label: f.url },
          },
        },
      },
      {
        links: [
          { platform: 'instagram', url: '' },
          { platform: 'youtube', url: '' },
          { platform: 'whatsapp', url: '' },
        ],
      },
      ({ puck: _puck, ...p }) => (
        <BlocksSocialIcons {...(p as unknown as BlocksSocialIconsProps)} />
      ),
    ),

    BlocksEmailSignup: block(
      'BlocksEmailSignup',
      {
        heading: inlineText(f.heading),
        placeholder: { type: 'text', label: f.placeholder },
        button: inlineText(f.button),
      },
      { heading: '', placeholder: copy.defaults.placeholder, button: copy.defaults.join },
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
      { text: { type: 'text', label: f.copyright } },
      { text: copy.defaults.copyright },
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
        methods: {
          type: 'array',
          label: f.methods,
          getItemSummary: (m: { label?: string }) => m.label || f.method,
          defaultItemProps: { label: '' },
          arrayFields: { label: { type: 'text', label: f.method } },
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
      },
      ({ puck: _puck, ...p }) => (
        <BlocksPaymentIcons {...(p as unknown as BlocksPaymentIconsProps)} />
      ),
    ),

    BlocksDivider: block(
      'BlocksDivider',
      {
        style: {
          type: 'radio',
          label: f.line,
          options: [
            { label: f.solid, value: 'solid' },
            { label: f.dashed, value: 'dashed' },
          ],
        },
      },
      { style: 'solid' },
      ({ id, style }) => (
        <BkSeparator blockId={id as string} variant={style === 'dashed' ? 'dashed' : 'solid'} />
      ),
    ),
  }
}
