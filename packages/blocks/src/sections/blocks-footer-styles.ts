/**
 * SOURCE OF TRUTH KEYWORDS: Blocks footer styles, footer layouts, section styles as block trees
 * WHAT:  The ready-made footers a merchant picks when adding the Blocks theme's Footer: five
 *        different trees of the same groups and blocks (Store and links, Store and links big,
 *        Links with badges, Newsletter first, Simple). Each child names only the settings it
 *        changes; `presetProps` fills the rest from that block's own defaults, so every piece is
 *        an ordinary block afterwards (moved, added, removed, restyled in Layers).
 * WHY:   one section with many settings gets cluttered; a few simple starting layouts that are
 *        all just blocks keep each one easy (the shadcnblocks builder's picture cards, ideas only).
 * WHERE: `../section-presets.ts` lists them under `BlocksFooter`; `bun run section-previews`
 *        draws each one; the next sections (Header, Hero …) follow the same pattern: a
 *        `blocks-<section>-styles.ts` beside this file.
 */
import { blocksFooterStylesContent as words } from '../data/blocks-footer-styles'
import { sectionPresetsContent as names } from '../data/section-presets'
import type { SectionPreset } from '../section-presets'

type Props = Record<string, unknown>
type Node = { type: string; props: Props }

/** A block in a style's tree: its type and the settings it changes (`content` for a group). */
const n = (type: string, props: Props = {}, content?: Node[]): Node => ({
  type,
  props: content ? { ...props, content } : props,
})

const G = words.groups

const menu = (m: { heading: string; menu: string }) =>
  n('BlocksMenu', { _name: m.heading, heading: m.heading, menu: m.menu })

/** Link columns: 4 across on a computer, 3 on a tablet, 2 on a phone. */
const columns = (name: string, menus: readonly { heading: string; menu: string }[]) =>
  n('BlocksGrid', { _name: name, columns: 4, phoneColumns: '2', gap: 32, width: 'fill' }, [
    ...menus.map(menu),
  ])

const brand = (withSocial = true) =>
  n('BlocksGroup', { _name: G.brand, gap: 16, maxWidth: 320 }, [
    n('BlocksLogo'),
    n('BlocksText', { body: words.tagline }),
    ...(withSocial ? [n('BlocksSocialIcons')] : []),
  ])

/** © on the left, the payment methods on the right (one under the other on a phone). */
const bottom = () =>
  n(
    'BlocksGroup',
    { _name: G.bottom, direction: 'row', justify: 'between', align: 'center', wrap: true },
    [n('BlocksCopyright'), n('BlocksPaymentIcons')],
  )

/** A row: one group beside another, a column on a phone. */
const top = (content: Node[]) =>
  n(
    'BlocksGroup',
    { _name: G.top, direction: 'row', gap: 48, justify: 'between', align: 'start' },
    content,
  )

/** Style 1: the brand on the left, 4 link columns on the right, then © and payments. */
const storeAndLinks = (): Node[] => [
  top([brand(), columns(G.links, words.menus)]),
  n('BlocksDivider'),
  bottom(),
]

/** One wide link section: its heading with "See all →" on the right, 4 columns under it. */
const wideSection = (section: (typeof words.wide)[number]) =>
  n('BlocksGroup', { _name: section.heading, gap: 24 }, [
    n(
      'BlocksGroup',
      {
        _name: G.moreHeading,
        direction: 'row',
        stackOnPhone: false,
        justify: 'between',
        align: 'center',
      },
      [
        n('BlocksHeading', { text: section.heading, size: 'h4' }),
        n('BlocksButton', { label: words.seeAll, href: '/collections/all', variant: 'link' }),
      ],
    ),
    columns(G.moreLinks, section.menus),
  ])

/** A link with an icon before it and, on some, a small badge after it. */
const quickLink = (link: (typeof words.quickLinks)[number]) =>
  n(
    'BlocksGroup',
    { _name: link.label, direction: 'row', stackOnPhone: false, align: 'center', gap: 10 },
    [
      n('BlocksIcon', { icon: link.icon, size: 'small' }),
      n('BlocksButton', { label: link.label, href: link.href, variant: 'link' }),
      ...(link.badge ? [n('BlocksBadge', { text: link.badge, variant: 'secondary' })] : []),
    ],
  )

const tree =
  (content: () => Node[], own: Props = {}) =>
  (defaults: Props): Props => ({ ...defaults, ...own, content: content() })

/** The Blocks footer's styles, the first one what the Add button adds. */
export const BLOCKS_FOOTER_STYLES: readonly SectionPreset[] = [
  { id: 'storeAndLinks', ...names.BlocksFooter.storeAndLinks, apply: tree(storeAndLinks) },
  {
    id: 'storeAndLinksBig',
    ...names.BlocksFooter.storeAndLinksBig,
    apply: tree(() => [
      top([brand(), columns(G.links, words.menus)]),
      n('BlocksDivider'),
      ...words.wide.map(wideSection),
      n('BlocksDivider'),
      bottom(),
    ]),
  },
  {
    id: 'linksWithBadges',
    ...names.BlocksFooter.linksWithBadges,
    apply: tree(() => [
      top([
        n('BlocksGroup', { _name: G.quick, gap: 16, maxWidth: 320 }, [
          n('BlocksHeading', { text: words.quickHeading, size: 'h4' }),
          n('BlocksGroup', { _name: G.quickList, gap: 12 }, words.quickLinks.map(quickLink)),
        ]),
        columns(G.links, words.menus),
      ]),
      n('BlocksDivider'),
      bottom(),
    ]),
  },
  {
    id: 'newsletterFirst',
    ...names.BlocksFooter.newsletterFirst,
    apply: tree(() => [
      n(
        'BlocksGroup',
        {
          _name: G.newsletter,
          direction: 'row',
          justify: 'between',
          align: 'center',
          gap: 24,
          borderStyle: 'solid',
          padding: { top: 32, bottom: 32, left: 32, right: 32 },
        },
        [
          n('BlocksGroup', { _name: G.newsletterWords, gap: 8 }, [
            n('BlocksHeading', { text: words.newsletterHeading, size: 'h3' }),
            n('BlocksText', { body: words.newsletterText }),
          ]),
          n('BlocksEmailSignup', { button: words.subscribe }),
        ],
      ),
      top([brand(false), columns(G.links, words.menus)]),
      n('BlocksDivider'),
      bottom(),
    ]),
  },
  {
    id: 'simple',
    ...names.BlocksFooter.simple,
    apply: tree(
      () => [
        n(
          'BlocksGroup',
          {
            _name: G.row,
            direction: 'row',
            justify: 'between',
            align: 'center',
            wrap: true,
            gap: 24,
          },
          [
            n('BlocksLogo'),
            n('BlocksMenu', { _name: words.menus[0].heading, menu: 'footer-shop', layout: 'row' }),
            n('BlocksSocialIcons'),
          ],
        ),
        n('BlocksDivider'),
        n('BlocksCopyright'),
      ],
      { gap: 24, paddingTop: 40, paddingBottom: 32 },
    ),
  },
]
