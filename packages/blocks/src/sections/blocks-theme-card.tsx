import type { ComponentConfig } from '@puckeditor/core'
import BlocksCardBadge, { type CardBadgeKind } from '../components/blocks-theme/blocks-card-badge'
import BlocksCardImage, { type CardImageHover } from '../components/blocks-theme/blocks-card-image'
import BlocksCardPrice from '../components/blocks-theme/blocks-card-price'
import BlocksCardQuickAdd from '../components/blocks-theme/blocks-card-quick-add'
import BlocksCardRating from '../components/blocks-theme/blocks-card-rating'
import BlocksCardSwatches from '../components/blocks-theme/blocks-card-swatches'
import BlocksCardTitle from '../components/blocks-theme/blocks-card-title'
import BlocksProductCard, {
  type CardLayout,
  type CardRadius,
  type CardRatio,
} from '../components/blocks-theme/blocks-product-card'
import { blocksCardContent as cc } from '../data/blocks-theme-card'
import type { CardProduct } from '../types'
import {
  CARD_CHILDREN,
  type CardNode,
  cardTree,
  migrateCard,
  migrateGrid,
} from './blocks-theme-card-tree'
import {
  block,
  C,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  segments,
  yesNo,
} from './blocks-theme-fields'
import type { SingleProductLoader } from './library'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme product card, card blocks, Card image, Quick add
 * WHAT:  The Product card as a tree of small blocks (Shopify Horizon's product card): the card is
 *        a container (picture shape, corners, details below or over the picture) whose child blocks
 *        read its product: Card image (second picture on hover, or scrub with the pointer), Card
 *        title, Card price, Card rating, Card badge, Card swatches and Quick add, beside any Text,
 *        Group or Button. A Product grid repeats the one card tree for every product.
 * WHERE: `./blocks-theme-commerce.tsx` (the grid) and `./blocks-theme.tsx` merge these in.
 */

type Options = { loadProduct?: SingleProductLoader | undefined }

const size = (label: string) =>
  L(
    segments(label, [
      ['small', cc.fields.small],
      ['medium', cc.fields.medium],
      ['large', cc.fields.large],
    ]),
  )

/** The card's own settings (a grid's card and a lone card share them). */
const cardFields = () => ({
  productHandle: C({ type: 'text', label: cc.fields.product }),
  content: { type: 'slot', label: cc.fields.blocks, allow: [...CARD_CHILDREN] },
  ratio: L(
    segments(cc.fields.ratio, [
      ['square', cc.fields.square],
      ['portrait', cc.fields.portrait],
      ['landscape', cc.fields.landscape],
      ['tall', cc.fields.tall],
    ]),
  ),
  radius: L(
    segments(cc.fields.radius, [
      ['theme', cc.fields.theme],
      ['none', cc.fields.none],
      ['round', cc.fields.round],
    ]),
  ),
  layout: L(
    segments(cc.fields.infoLayout, [
      ['below', cc.fields.below],
      ['over', cc.fields.over],
    ]),
  ),
})

/** The card blocks' configs (the Product card itself comes after, built over their defaults). */
function cardLeaves(): Record<string, ComponentConfig> {
  return {
    BlocksCardImage: block(
      'BlocksCardImage',
      {
        fields: {
          hover: C(
            segments(cc.fields.hover, [
              ['swap', cc.fields.swap],
              ['zoom', cc.fields.zoom],
              ['none', cc.fields.still],
            ]),
          ),
          scrub: C(yesNo(cc.fields.scrub)),
        },
      },
      { hover: 'swap', scrub: false },
      ({ puck, hover, scrub }) => (
        <BlocksCardImage
          editing={isEditing(puck)}
          hover={hover as CardImageHover}
          scrub={scrub === true}
        />
      ),
    ),
    BlocksCardTitle: block(
      'BlocksCardTitle',
      {
        fields: {
          showVendor: C(yesNo(cc.fields.showVendor)),
          size: size(cc.fields.size),
          lines: L(
            segments(cc.fields.lines, [
              ['one', cc.fields.one],
              ['two', cc.fields.two],
              ['all', cc.fields.all],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { showVendor: false, size: 'small', lines: 'two', ...leafDefaults(false) },
      ({ puck, showVendor, size: s, lines }) => (
        <BlocksCardTitle
          editing={isEditing(puck)}
          showVendor={showVendor === true}
          size={s as 'small'}
          lines={lines as 'two'}
        />
      ),
    ),
    BlocksCardPrice: block(
      'BlocksCardPrice',
      {
        fields: {
          showCompare: C(yesNo(cc.fields.showCompare)),
          size: size(cc.fields.size),
          ...leafLayout(false),
        },
      },
      { showCompare: true, size: 'small', ...leafDefaults(false) },
      ({ puck, showCompare, size: s }) => (
        <BlocksCardPrice
          editing={isEditing(puck)}
          showCompare={showCompare !== false}
          size={s as 'small'}
        />
      ),
    ),
    BlocksCardRating: block(
      'BlocksCardRating',
      { fields: { showCount: C(yesNo(cc.fields.showCount)), ...leafLayout(false) } },
      { showCount: true, ...leafDefaults(false) },
      ({ puck, showCount }) => (
        <BlocksCardRating editing={isEditing(puck)} showCount={showCount !== false} />
      ),
    ),
    BlocksCardBadge: block(
      'BlocksCardBadge',
      {
        fields: {
          kind: C({
            type: 'select',
            label: cc.fields.kind,
            options: [
              { label: cc.fields.auto, value: 'auto' },
              { label: cc.fields.sale, value: 'sale' },
              { label: cc.fields.soldOut, value: 'soldOut' },
              { label: cc.fields.newItem, value: 'new' },
              { label: cc.fields.custom, value: 'custom' },
            ],
          }),
          text: C({
            type: 'text',
            label: cc.fields.text,
            visibleIf: { field: 'kind', is: 'custom' },
          }),
          newDays: C({
            type: 'number',
            label: cc.fields.newDays,
            min: 1,
            max: 365,
            visibleIf: { field: 'kind', is: 'new' },
          }),
          position: L(
            segments(cc.fields.position, [
              ['corner', cc.fields.corner],
              ['inline', cc.fields.inline],
            ]),
          ),
          variant: L(
            segments(cc.fields.style, [
              ['default', cc.fields.filled],
              ['secondary', cc.fields.soft],
              ['outline', cc.fields.outline],
            ]),
          ),
        },
      },
      { kind: 'auto', text: '', newDays: 30, position: 'corner', variant: 'default' },
      ({ puck, kind, text, newDays, position, variant }) => (
        <BlocksCardBadge
          editing={isEditing(puck)}
          kind={kind as CardBadgeKind}
          text={(text as string) ?? ''}
          newDays={newDays as number}
          position={position as 'corner'}
          variant={variant as 'default'}
        />
      ),
    ),
    BlocksCardSwatches: block(
      'BlocksCardSwatches',
      {
        fields: {
          max: C({ type: 'number', label: cc.fields.maxSwatches, min: 1, max: 12 }),
          size: size(cc.fields.size),
          shape: L(
            segments(cc.fields.shape, [
              ['circle', cc.fields.circle],
              ['square', cc.fields.squareShape],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { max: 5, size: 'small', shape: 'circle', ...leafDefaults(false) },
      ({ puck, max, size: s, shape }) => (
        <BlocksCardSwatches
          editing={isEditing(puck)}
          max={max as number}
          size={s as 'small'}
          shape={shape as 'circle'}
        />
      ),
    ),
    BlocksCardQuickAdd: block(
      'BlocksCardQuickAdd',
      {
        fields: {
          variant: C(
            segments(cc.fields.button, [
              ['default', cc.fields.default],
              ['outline', cc.fields.outline],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { variant: 'outline', ...leafDefaults(false), width: 'fill' },
      ({ puck, variant, width }) => (
        <BlocksCardQuickAdd
          editing={isEditing(puck)}
          variant={variant === 'default' ? 'default' : 'outline'}
          width={width === 'fit' ? 'fit' : 'fill'}
        />
      ),
    ),
  }
}

const LEAVES = cardLeaves()
/** A card block's defaults, for the trees a card starts with or is moved to. */
const defaultsOf = (type: string) =>
  (LEAVES[type]?.defaultProps as Record<string, unknown> | undefined) ?? {}

/** A grid's props with a fixed card saved before the card blocks moved to the card tree. */
export const migrateGridCard = (props: Record<string, unknown>) => migrateGrid(props, defaultsOf)

/** A grid's one card, as a new grid starts with. */
export const defaultGridCard = (): CardNode[] => [cardTree(defaultsOf)]

/** The card blocks and the Product card that holds them. */
export function blocksCardBlocks(options: Options): Record<string, ComponentConfig> {
  const leaves = LEAVES
  return {
    ...leaves,
    BlocksProductCard: block(
      'BlocksProductCard',
      { fields: cardFields() },
      {
        productHandle: '',
        ratio: 'square',
        radius: 'theme',
        layout: 'below',
        content: cardTree(defaultsOf).props.content as CardNode[],
      },
      ({ puck, id, content, resolved, productHandle, ratio, radius, layout }) => (
        <BlocksProductCard
          id={id as string}
          content={content}
          product={(resolved as CardProduct | null | undefined) ?? null}
          ownProduct={typeof productHandle === 'string' && productHandle.trim() !== ''}
          editing={isEditing(puck)}
          ratio={ratio as CardRatio}
          radius={radius as CardRadius}
          layout={layout as CardLayout}
        />
      ),
      {
        resolveData: async ({ props }) => {
          const handle = typeof props.productHandle === 'string' ? props.productHandle.trim() : ''
          const resolved =
            handle && options.loadProduct
              ? await options.loadProduct(handle).catch(() => null)
              : null
          const shown = migrateCard(props, defaultsOf)
          return { props: { ...shown, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  }
}
