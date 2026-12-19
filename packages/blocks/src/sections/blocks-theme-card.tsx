import type { ComponentConfig } from '@puckeditor/core'
import BlocksCardBadge, { type CardBadgeKind } from '../components/blocks-theme/blocks-card-badge'
import BlocksCardImage, { type CardImageHover } from '../components/blocks-theme/blocks-card-image'
import BlocksCardPrice from '../components/blocks-theme/blocks-card-price'
import BlocksCardQuickAdd from '../components/blocks-theme/blocks-card-quick-add'
import BlocksCardRating from '../components/blocks-theme/blocks-card-rating'
import BlocksCardSwatches from '../components/blocks-theme/blocks-card-swatches'
import BlocksCardTitle from '../components/blocks-theme/blocks-card-title'
import BlocksCardWishlist from '../components/blocks-theme/blocks-card-wishlist'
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
  picturesWanted,
} from './blocks-theme-card-tree'
import {
  block,
  C,
  designId,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  px,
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
  gap: L(px(cc.fields.gap, 48)),
  even: L(yesNo(cc.fields.even)),
  // Added later with no default: a card saved before it draws the same.
  boxed: L({ ...yesNo(cc.fields.boxed), visibleIf: { field: 'layout', is: 'below' } }),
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
          scrubLook: C({
            ...segments(cc.fields.scrubLook, [
              ['dots', cc.fields.swapInPlace],
              ['strip', cc.fields.filmStrip],
            ]),
            visibleIf: { field: 'scrub', is: true },
          }),
          pictures: C({
            type: 'number',
            label: cc.fields.pictures,
            min: 2,
            max: 6,
            visibleIf: { field: 'scrub', is: true },
          }),
          blend: C(yesNo(cc.fields.blend)),
          plate: C(yesNo(cc.fields.plate)),
          // Added later with no default, as are the price's larger line below.
          outline: L(yesNo(cc.fields.hairline)),
        },
      },
      { hover: 'swap', scrub: false, scrubLook: 'dots', pictures: 2, blend: false, plate: false },
      ({ puck, id, hover, scrub, scrubLook, blend, plate, outline }) => (
        <BlocksCardImage
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
          hover={hover as CardImageHover}
          scrub={scrub === true}
          scrubLook={scrubLook === 'strip' ? 'strip' : 'dots'}
          blend={blend === true}
          plate={plate === true}
          outline={outline === true}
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
          reserve: L(yesNo(cc.fields.reserve)),
          hideBrand: C(yesNo(cc.fields.hideBrand)),
          font: L(
            segments(cc.fields.font, [
              ['body', cc.fields.bodyFont],
              ['heading', cc.fields.headingFont],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        showVendor: false,
        size: 'small',
        lines: 'two',
        reserve: false,
        hideBrand: false,
        font: 'body',
        ...leafDefaults(false),
      },
      ({ puck, id, showVendor, size: s, lines, reserve, hideBrand, font }) => (
        <BlocksCardTitle
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
          showVendor={showVendor === true}
          size={s as 'small'}
          lines={lines as 'two'}
          reserve={reserve === true}
          hideBrand={hideBrand === true}
          font={font === 'heading' ? 'heading' : 'body'}
        />
      ),
    ),
    BlocksCardPrice: block(
      'BlocksCardPrice',
      {
        fields: {
          showCompare: C(yesNo(cc.fields.showCompare)),
          saving: C(yesNo(cc.fields.saving)),
          showFrom: C(yesNo(cc.fields.showFrom)),
          roomy: L({ ...yesNo(cc.fields.roomy), visibleIf: { field: 'saving', is: true } }),
          size: size(cc.fields.size),
          font: L(
            segments(cc.fields.font, [
              ['body', cc.fields.bodyFont],
              ['heading', cc.fields.headingFont],
            ]),
          ),
          status: C(yesNo(cc.fields.status)),
          ...leafLayout(false),
        },
      },
      {
        showCompare: true,
        saving: false,
        showFrom: true,
        size: 'small',
        font: 'body',
        status: false,
        ...leafDefaults(false),
      },
      ({ puck, id, showCompare, saving, showFrom, roomy, size: s, font, status }) => (
        <BlocksCardPrice
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
          showCompare={showCompare !== false}
          saving={saving === true}
          roomy={roomy === true}
          showFrom={showFrom !== false}
          size={s as 'small'}
          font={font === 'heading' ? 'heading' : 'body'}
          status={status === true}
        />
      ),
    ),
    BlocksCardRating: block(
      'BlocksCardRating',
      {
        fields: {
          showValue: C(yesNo(cc.fields.showValue)),
          showCount: C(yesNo(cc.fields.showCount)),
          accent: L(yesNo(cc.fields.accentStars)),
          ...leafLayout(false),
        },
      },
      { showValue: false, showCount: true, accent: false, ...leafDefaults(false) },
      ({ puck, id, showValue, showCount, accent }) => (
        <BlocksCardRating
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
          showValue={showValue === true}
          showCount={showCount !== false}
          accent={accent === true}
        />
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
              { label: cc.fields.stock, value: 'stock' },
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
      ({ puck, id, kind, text, newDays, position, variant }) => (
        <BlocksCardBadge
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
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
      ({ puck, id, max, size: s, shape }) => (
        <BlocksCardSwatches
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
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
              ['dark', cc.fields.dark],
            ]),
          ),
          label: C({ type: 'text', label: cc.fields.buttonText }),
          preorderOpens: C(yesNo(cc.fields.preorderOpens)),
          size: L(
            segments(cc.fields.size, [
              ['default', cc.fields.medium],
              ['tall', cc.fields.large],
            ]),
          ),
          caps: L(yesNo(cc.fields.caps)),
          ...leafLayout(false),
        },
      },
      {
        variant: 'outline',
        label: '',
        preorderOpens: false,
        size: 'default',
        caps: false,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({ puck, id, variant, width, label, preorderOpens, size: s, caps }) => (
        <BlocksCardQuickAdd
          editing={isEditing(puck)}
          blockId={designId(puck, id)}
          variant={variant === 'default' || variant === 'dark' ? variant : 'outline'}
          width={width === 'fit' ? 'fit' : 'fill'}
          label={(label as string) ?? ''}
          preorderOpens={preorderOpens === true}
          size={s === 'tall' ? 'tall' : 'default'}
          caps={caps === true}
        />
      ),
    ),
    BlocksCardWishlist: block('BlocksCardWishlist', { fields: {} }, {}, ({ puck, id }) => (
      <BlocksCardWishlist editing={isEditing(puck)} blockId={designId(puck, id)} />
    )),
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
        gap: 12,
        even: false,
        content: cardTree(defaultsOf).props.content as CardNode[],
      },
      ({ puck, id, content, resolved, productHandle, ratio, radius, layout, gap, even, boxed }) => (
        <BlocksProductCard
          id={id as string}
          content={content}
          product={(resolved as CardProduct | null | undefined) ?? null}
          ownProduct={typeof productHandle === 'string' && productHandle.trim() !== ''}
          editing={isEditing(puck)}
          ratio={ratio as CardRatio}
          radius={radius as CardRadius}
          layout={layout as CardLayout}
          gap={gap === 12 ? undefined : (gap as number | undefined)}
          even={even === true}
          boxed={boxed === true}
        />
      ),
      {
        resolveData: async ({ props }) => {
          const handle = typeof props.productHandle === 'string' ? props.productHandle.trim() : ''
          const shown = migrateCard(props, defaultsOf)
          const pictures = picturesWanted(shown.content)
          const asked: [string, number?] = pictures > 2 ? [handle, pictures] : [handle]
          const resolved =
            handle && options.loadProduct
              ? await options.loadProduct(...asked).catch(() => null)
              : null
          return { props: { ...shown, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  }
}
