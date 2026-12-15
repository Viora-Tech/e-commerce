/**
 * SOURCE OF TRUTH: the Blocks theme's starting content. WHAT each group and block type's default
 * settings (`BLOCKS_DEFAULTS`, the same values the blocks' Puck `defaultProps` carry; a test in
 * the admin keeps the two equal) and the footer the theme starts with, built as a tree of groups
 * and blocks to match the Figma footer (Storefront · Sections, 704:109532). WHY a new Blocks
 * theme stores this footer as its footer group, so Layers shows the same tree as the page.
 * Pure: no database, safe for client components.
 */
import type { StoredBlock } from './nested-blocks'
import type { TemplateData } from './templates-data'

/** Every group and block type of the Blocks theme, and the footer section that holds them. */
export const BLOCKS_THEME_TYPES = {
  footer: 'BlocksFooter',
  group: 'BlocksGroup',
  heading: 'BlocksHeading',
  text: 'BlocksText',
  button: 'BlocksButton',
  menu: 'BlocksMenu',
  logo: 'BlocksLogo',
  socialIcons: 'BlocksSocialIcons',
  emailSignup: 'BlocksEmailSignup',
  copyright: 'BlocksCopyright',
  paymentIcons: 'BlocksPaymentIcons',
  divider: 'BlocksDivider',
} as const
export type BlocksThemeType = (typeof BLOCKS_THEME_TYPES)[keyof typeof BLOCKS_THEME_TYPES]

const T = BLOCKS_THEME_TYPES

/** A colour a block can override (its "Colours" settings); empty keeps the theme's. */
export type BlockColourKey =
  | 'background'
  | 'text'
  | 'border'
  | 'button'
  | 'buttonText'
  | 'input'
  | 'line'
  | 'pill'

/** Which colours each type offers, in panel order (the blocks package keeps the same list). */
export const BLOCK_COLOUR_KEYS: Record<BlocksThemeType, readonly BlockColourKey[]> = {
  [T.footer]: ['background', 'text'],
  [T.group]: ['background', 'text', 'border'],
  [T.heading]: ['text', 'background'],
  [T.text]: ['text', 'background'],
  [T.button]: ['button', 'buttonText'],
  [T.menu]: ['text'],
  [T.logo]: ['text'],
  [T.socialIcons]: ['text'],
  [T.emailSignup]: ['button', 'buttonText', 'input'],
  [T.copyright]: ['text'],
  [T.paymentIcons]: ['text', 'pill'],
  [T.divider]: ['line'],
}

/** A leaf block's Layout defaults: fit width, left aligned (and no max width for words). */
const LEAF = { width: 'fit', alignment: 'left' }
const WORDS = { ...LEAF, maxWidth: 'none' }

const OWN: Record<BlocksThemeType, Record<string, unknown>> = {
  // The footer works like a group (Layout, Content width); these draw it as it always drew.
  [T.footer]: {
    content: [],
    direction: 'column',
    align: 'stretch',
    justify: 'start',
    gap: 40,
    wrap: false,
    stackOnPhone: true,
    contentWidth: 'page',
    paddingTop: 64,
    paddingBottom: 48,
  },
  [T.group]: {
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
  },
  [T.heading]: { text: 'Heading', ...WORDS, size: 'h3' },
  [T.text]: { body: '<p>Tell shoppers what your store is about.</p>', ...WORDS, preset: 'p' },
  [T.button]: { label: 'Shop now', href: '/collections/all', variant: 'default', ...LEAF },
  [T.menu]: { menu: '', heading: '', layout: 'column', hideOnPhone: false, ...LEAF },
  [T.logo]: { image: { url: '', alt: '' }, logoWidth: 140, ...LEAF },
  [T.socialIcons]: {
    links: [
      { platform: 'instagram', url: '' },
      { platform: 'youtube', url: '' },
      { platform: 'whatsapp', url: '' },
    ],
    ...LEAF,
  },
  [T.emailSignup]: { heading: '', placeholder: 'you@email.com', button: 'Join', ...LEAF },
  [T.copyright]: { text: '© {year} {store}. All rights reserved.', ...LEAF },
  [T.paymentIcons]: {
    methods: [
      { label: 'UPI' },
      { label: 'RuPay' },
      { label: 'Visa' },
      { label: 'Mastercard' },
      { label: 'COD' },
    ],
    ...LEAF,
  },
  [T.divider]: { style: 'solid', ...LEAF },
}

/**
 * Default settings per type, without `id` (and an empty `content` slot for containers); every
 * type ends with its empty `colours`.
 */
export const BLOCKS_DEFAULTS = Object.fromEntries(
  Object.entries(OWN).map(([type, props]) => [
    type,
    {
      ...props,
      colours: Object.fromEntries(BLOCK_COLOUR_KEYS[type as BlocksThemeType].map((k) => [k, ''])),
      // Padding per side on every block (the footer has its own top and bottom).
      ...(type === T.footer ? {} : { padding: { top: 0, bottom: 0, left: 0, right: 0 } }),
    },
  ]),
) as unknown as Record<BlocksThemeType, Record<string, unknown>>

const node = (
  type: BlocksThemeType,
  id: string,
  props: Record<string, unknown> = {},
  content?: StoredBlock[],
): StoredBlock => ({
  type,
  props: {
    ...structuredClone(BLOCKS_DEFAULTS[type]),
    ...props,
    id,
    ...(content ? { content } : {}),
  },
})

/**
 * The footer a Blocks theme starts with:
 * Top (row): Brand (column: Logo, Text, Social icons), Menus Shop, Help and About, Newsletter
 * (column: Heading, Email signup); a Divider; Bottom (row, space between): Copyright, Payment icons.
 * Menus point at the store's usual handles; one the store does not have draws nothing.
 */
export function blocksFooterSection(): StoredBlock {
  return node(T.footer, 'blocks-footer', {}, [
    node(
      T.group,
      'blocks-footer-top',
      { _name: 'Top', direction: 'row', gap: 48, justify: 'between', align: 'start' },
      [
        node(
          T.group,
          'blocks-footer-brand',
          { _name: 'Brand', gap: 16, width: 'fill', maxWidth: 360 },
          [
            node(T.logo, 'blocks-footer-logo'),
            node(T.text, 'blocks-footer-tagline', {
              body: '<p>Pro-grade gear, designed in India. Built for the grind.</p>',
            }),
            node(T.socialIcons, 'blocks-footer-social'),
          ],
        ),
        node(T.menu, 'blocks-footer-shop', { _name: 'Shop', menu: 'footer-shop', heading: 'Shop' }),
        node(T.menu, 'blocks-footer-help', { _name: 'Help', menu: 'footer-help', heading: 'Help' }),
        node(T.menu, 'blocks-footer-about', {
          _name: 'About',
          menu: 'footer-about',
          heading: 'About',
        }),
        node(T.group, 'blocks-footer-newsletter', { _name: 'Newsletter', gap: 16, maxWidth: 320 }, [
          node(T.heading, 'blocks-footer-newsletter-heading', { text: 'Get drops first' }),
          node(T.emailSignup, 'blocks-footer-signup'),
        ]),
      ],
    ),
    node(T.divider, 'blocks-footer-divider'),
    node(
      T.group,
      'blocks-footer-bottom',
      { _name: 'Bottom', direction: 'row', justify: 'between', align: 'center', wrap: true },
      [
        node(T.copyright, 'blocks-footer-copyright'),
        node(T.paymentIcons, 'blocks-footer-payments'),
      ],
    ),
  ])
}

/**
 * A new theme's footer group (Figma "Editor sidebars · Shopify copy", frame 69): the footer above
 * as two sections, the Footer with its columns straight inside it and a Bottom bar with the
 * copyright, payment and policy line. Drawn the same as the one section; saved footers keep theirs.
 */
function blocksFooterGroup(): StoredBlock[] {
  const [top, divider, bottom] = blocksFooterSection().props.content as [
    StoredBlock,
    StoredBlock,
    StoredBlock,
  ]
  const names: Record<string, string> = {
    'blocks-footer-brand': 'Brand and about',
    'blocks-footer-newsletter': 'Email signup',
  }
  const columns = (top.props.content as StoredBlock[]).map((block) => {
    const _name = names[String(block.props.id)]
    return _name ? { ...block, props: { ...block.props, _name } } : block
  })
  const row = { direction: 'row', justify: 'between' }
  return [
    node(
      T.footer,
      'blocks-footer',
      { ...row, gap: 48, align: 'start', paddingBottom: 40 },
      columns,
    ),
    node(
      T.footer,
      'blocks-footer-bar',
      { _name: 'Bottom bar', ...row, align: 'center', wrap: true, paddingTop: 0 },
      [
        divider,
        ...(bottom.props.content as StoredBlock[]),
        node(T.menu, 'blocks-footer-policies', {
          _name: 'Policy links',
          source: 'policies',
          layout: 'row',
          smallLinks: true,
        }),
      ],
    ),
  ]
}

/** The Blocks theme's stored templates: header and home empty, the footer group its footer. */
export function blocksThemeTemplate(key: 'header' | 'footer' | 'home'): TemplateData {
  return {
    root: { props: {} },
    content: key === 'footer' ? (blocksFooterGroup() as TemplateData['content']) : [],
    zones: {},
  }
}

export const BLOCKS_THEME_TEMPLATES = ['header', 'footer', 'home'] as const
