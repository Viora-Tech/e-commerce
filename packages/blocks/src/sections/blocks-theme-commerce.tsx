import type { ComponentConfig } from '@puckeditor/core'
import BlocksBadge, { type BadgeVariant } from '../components/blocks-theme/blocks-badge'
import BlocksProductCard, {
  type CardOptions,
  type CardRatio,
} from '../components/blocks-theme/blocks-product-card'
import BlocksProductGrid, {
  type ProductGridLayout,
} from '../components/blocks-theme/blocks-product-grid'
import { BK } from '../components/blocks-theme/blocks-theme-styles'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import type { CardProduct } from '../types'
import {
  block,
  C,
  inSection,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  px,
  S,
  segments,
  yesNo,
} from './blocks-theme-fields'
import { inlineText } from './inline-fields'
import type { SingleProductLoader } from './library'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme store blocks, product card, product grid, badge
 * WHAT:  The Blocks theme's store blocks: Badge, Product card (one chosen product) and Product grid
 *        (a collection's products as a grid or carousel of the same cards). Real products come
 *        from the store loaders in `resolveData`; with none, the editor shows stand-in cards and
 *        a hint, and the live site draws nothing.
 * WHERE: `./blocks-theme.tsx` merges these into `blocksThemeSections`.
 */

/** The store's products for a grid: a collection's, or the newest when none is named. */
export type BlocksProductsLoader = (query: {
  collectionHandle?: string | undefined
  limit: number
}) => Promise<CardProduct[]>

type Options = {
  loadProducts?: BlocksProductsLoader | undefined
  loadProduct?: SingleProductLoader | undefined
}

/** The card settings a Product card and a Product grid share (Layout → picture, badge, brand). */
const cardFields = () => ({
  ratio: L(
    segments(sc.fields.ratio, [
      ['square', sc.fields.square],
      ['portrait', sc.fields.portrait],
      ['landscape', sc.fields.landscape],
    ]),
  ),
  showBadge: L(yesNo(sc.fields.showBadge)),
  showVendor: L(yesNo(sc.fields.showVendor)),
})
const CARD_DEFAULTS = { ratio: 'square', showBadge: true, showVendor: false }

const cardOf = (p: Record<string, unknown>): CardOptions => ({
  ratio: p.ratio as CardRatio,
  showBadge: p.showBadge !== false,
  showVendor: p.showVendor === true,
})

/** An editor-only line under a block that has nothing real to show. */
const Hint = ({ text }: { text: string }) => <p className={`mt-3 text-sm ${BK.muted}`}>{text}</p>

const clampLimit = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(24, Math.max(1, Math.round(n))) : 4

export function blocksCommerceLeaves(options: Options): Record<string, ComponentConfig> {
  return {
    BlocksBadge: block(
      'BlocksBadge',
      {
        fields: {
          text: C(inlineText(sc.fields.badgeText)),
          variant: C(
            segments(sc.fields.badgeVariant, [
              ['default', sc.fields.filled],
              ['secondary', sc.fields.soft],
              ['outline', sc.fields.outline],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { text: sc.defaults.badge, variant: 'default', ...leafDefaults(false) },
      ({ text, variant }) => (
        <BlocksBadge text={(text as string) ?? ''} variant={variant as BadgeVariant} />
      ),
    ),
    BlocksProductCard: block(
      'BlocksProductCard',
      {
        fields: {
          productHandle: C({ type: 'text', label: sc.fields.product }),
          ...cardFields(),
        },
      },
      { productHandle: '', ...CARD_DEFAULTS },
      ({ puck, resolved, ...p }) => {
        const product = (resolved as CardProduct | null | undefined) ?? null
        if (!product && !isEditing(puck)) return null
        return (
          <div className="w-full">
            <BlocksProductCard product={product} {...cardOf(p)} />
            {product ? null : <Hint text={sc.hints.pickProduct} />}
          </div>
        )
      },
      {
        resolveData: async ({ props }) => {
          const handle = typeof props.productHandle === 'string' ? props.productHandle.trim() : ''
          const resolved =
            handle && options.loadProduct
              ? await options.loadProduct(handle).catch(() => null)
              : null
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
    BlocksProductGrid: block(
      'BlocksProductGrid',
      {
        fields: {
          collectionHandle: C({
            type: 'text',
            label: sc.fields.collection,
            collectionPicker: true,
          }),
          limit: C({ type: 'number', label: sc.fields.limit, min: 1, max: 24 }),
          layout: L(
            segments(sc.fields.layout, [
              ['grid', sc.fields.grid],
              ['carousel', sc.fields.carousel],
            ]),
          ),
          columns: L({ type: 'number', label: sc.fields.columns, min: 2, max: 6 }),
          phoneColumns: L(
            segments(sc.fields.phoneColumns, [
              ['1', '1'],
              ['2', '2'],
            ]),
          ),
          gap: inSection(S.layout, px(sc.fields.gap, 96)),
          ...cardFields(),
        },
      },
      {
        collectionHandle: '',
        limit: 4,
        layout: 'grid',
        columns: 4,
        phoneColumns: '2',
        gap: 24,
        ...CARD_DEFAULTS,
      },
      ({ puck, resolved, limit, layout, columns, phoneColumns, gap, ...p }) => {
        const products = (resolved as CardProduct[] | undefined) ?? []
        const editing = isEditing(puck)
        if (products.length === 0 && !editing) return null
        return (
          <div className="w-full">
            <BlocksProductGrid
              products={products}
              layout={layout as ProductGridLayout}
              columns={columns as number}
              phoneColumns={Number(phoneColumns)}
              gap={gap as number}
              placeholders={editing ? clampLimit(limit) : 0}
              {...cardOf(p)}
            />
            {products.length === 0 ? <Hint text={sc.hints.noProducts} /> : null}
          </div>
        )
      },
      {
        resolveData: async ({ props }) => {
          const handle =
            typeof props.collectionHandle === 'string' ? props.collectionHandle.trim() : ''
          const resolved = options.loadProducts
            ? await options
                .loadProducts({
                  collectionHandle: handle || undefined,
                  limit: clampLimit(props.limit),
                })
                .catch(() => [])
            : []
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  }
}
