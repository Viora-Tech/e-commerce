import { blocksCardContent as copy } from '../data/blocks-theme-card'
import { GROUP_DEFAULTS } from './blocks-theme-fields'

/**
 * The Product card's starting block tree and the move from the fixed card saved before 14 Dec
 * 2026 (a Product card or grid with `ratio`, `showBadge` and `showVendor` and no blocks) to that
 * tree. Pure: the grid's and the card's `resolveData` call it, so the editor and the storefront
 * draw an older card the same way and the editor saves the tree once the page is saved.
 */

export type CardNode = { type: string; props: Record<string, unknown> }

/** The card blocks (`./blocks-theme-card.tsx`), also listed in the Blocks theme's sections. */
export const CARD_BLOCKS = [
  'BlocksCardImage',
  'BlocksCardTitle',
  'BlocksCardPrice',
  'BlocksCardRating',
  'BlocksCardBadge',
  'BlocksCardSwatches',
  'BlocksCardQuickAdd',
  'BlocksCardWishlist',
] as const

/** What a Product card holds: its own blocks and the generic ones. */
export const CARD_CHILDREN = [
  ...CARD_BLOCKS,
  'BlocksGroup',
  'BlocksText',
  'BlocksHeading',
  'BlocksButton',
  'BlocksBadge',
  'BlocksIcon',
  'BlocksDivider',
] as const

/** The most pictures any Card image in these blocks (however deep) scrubs through; two by default. */
export function picturesWanted(blocks: unknown): number {
  if (!Array.isArray(blocks)) return 2
  return (blocks as CardNode[]).reduce((most, { type, props }) => {
    const own = type === 'BlocksCardImage' && props?.scrub === true ? Number(props.pictures) : 2
    return Math.max(most, Math.min(6, own || 2), picturesWanted(props?.content))
  }, 2)
}

/** The settings a fixed card was saved with. */
type Legacy = { showBadge?: unknown; showVendor?: unknown }

const LEGACY_KEYS = ['showBadge', 'showVendor'] as const

/** A card or grid saved as the fixed card (before the card was a tree of blocks). */
export const isLegacyCard = (props: Record<string, unknown>): boolean =>
  LEGACY_KEYS.some((k) => k in props)

/**
 * The card's tree: Card image, Card badge (on the picture), then a Details group with Card title,
 * Card price, Card rating and Card swatches (the last two hide when the product has none). With
 * `base`, every block gets an id from it (`<base>-image` …), so a migrated card keeps the same ids
 * on every load; without one, Puck gives the ids when the card is added.
 */
export function cardTree(
  defaultsOf: (type: string) => Record<string, unknown>,
  base?: string,
  legacy: Legacy = {},
): CardNode {
  const node = (type: string, key: string, props: Record<string, unknown> = {}): CardNode => ({
    type,
    props: { ...defaultsOf(type), ...props, ...(base ? { id: `${base}-${key}` } : {}) },
  })
  const details = node('BlocksGroup', 'details', {
    ...GROUP_DEFAULTS,
    _name: copy.details,
    gap: 4,
    content: [
      node('BlocksCardTitle', 'title', legacy.showVendor === true ? { showVendor: true } : {}),
      node('BlocksCardPrice', 'price'),
      node('BlocksCardRating', 'rating'),
      node('BlocksCardSwatches', 'swatches'),
    ],
  })
  return node('BlocksProductCard', 'card', {
    content: [
      node('BlocksCardImage', 'image'),
      ...(legacy.showBadge === false ? [] : [node('BlocksCardBadge', 'badge')]),
      details,
    ],
  })
}

/**
 * A fixed card's props as a card tree: a lone Product card keeps its product and picture shape and
 * gets the blocks; the old switches go. Props already holding the tree come back unchanged.
 */
export function migrateCard(
  props: Record<string, unknown>,
  defaultsOf: (type: string) => Record<string, unknown>,
): Record<string, unknown> {
  if (!isLegacyCard(props)) return props
  const { showBadge, showVendor, ...rest } = props
  const base = typeof props.id === 'string' && props.id ? props.id : 'card'
  const tree = cardTree(defaultsOf, base, { showBadge, showVendor })
  return { ...rest, content: tree.props.content }
}

/**
 * A grid saved with the fixed card: its one Product card (picture shape from the grid) with the
 * blocks the old switches asked for; the old card settings leave the grid.
 */
export function migrateGrid(
  props: Record<string, unknown>,
  defaultsOf: (type: string) => Record<string, unknown>,
): Record<string, unknown> {
  if (!isLegacyCard(props)) return props
  const { showBadge, showVendor, ratio, ...rest } = props
  const base = typeof props.id === 'string' && props.id ? props.id : 'grid'
  const card = cardTree(defaultsOf, `${base}-card`, { showBadge, showVendor })
  const shaped = typeof ratio === 'string' ? { ...card.props, ratio } : card.props
  return { ...rest, content: [{ type: card.type, props: { ...shaped, id: `${base}-card` } }] }
}
