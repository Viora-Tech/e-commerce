import type { ComponentConfig } from '@puckeditor/core'
import BlocksBadge, { type BadgeVariant } from '../components/blocks-theme/blocks-badge'
import BlocksCollectionCard, {
  type CollectionTextPosition,
} from '../components/blocks-theme/blocks-collection-card'
import type { CardRatio } from '../components/blocks-theme/blocks-product-card'
import BlocksProductGrid, {
  type ProductGridLayout,
} from '../components/blocks-theme/blocks-product-grid'
import { BK } from '../components/blocks-theme/blocks-theme-styles'
import { blocksContentCopy as cc } from '../data/blocks-theme-content'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import type { CardCollection, CardProduct } from '../types'
import { blocksCardBlocks, defaultGridCard, migrateGridCard } from './blocks-theme-card'
import { picturesWanted } from './blocks-theme-card-tree'
import {
  block,
  C,
  choice,
  designId,
  inSection,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  phoneLayout,
  phoneLayoutOf,
  px,
  S,
  segments,
  yesNo,
} from './blocks-theme-fields'
import type { SectionMetadata } from './dynamic'
import { inlineText } from './inline-fields'
import type { CollectionLoader, SingleProductLoader } from './library'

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
  pictures?: number | undefined
  /** A product's id: the merchant's own picks for it, then others like it. */
  relatedTo?: string | undefined
  /** With `relatedTo`: the closest matches (picks, then same brand and kind) that are in stock. */
  inStock?: boolean | undefined
}) => Promise<CardProduct[]>

/** Every collection of the store, in its own order (a card with none chosen takes the Nth). */
export type CollectionListLoader = () => Promise<CardCollection[]>

/** The shopper's recently viewed products, newest first (the storefront reads its cookie). */
export type RecentlyViewedLoader = (limit: number) => Promise<CardProduct[]>

type Options = {
  loadRecentlyViewed?: RecentlyViewedLoader | undefined
  loadProducts?: BlocksProductsLoader | undefined
  loadProduct?: SingleProductLoader | undefined
  loadCollections?: CollectionLoader | undefined
  loadCollectionList?: CollectionListLoader | undefined
}

/** The store's collections once per render (every card with none chosen shares it). */
const collectionListOf = (load: CollectionListLoader | undefined) => {
  let pending: Promise<CardCollection[]> | null = null
  return () => {
    pending ??= load ? load().catch(() => []) : Promise.resolve([])
    return pending
  }
}

/** An editor-only line under a block that has nothing real to show. */
const Hint = ({ text }: { text: string }) => <p className={`mt-3 text-sm ${BK.muted}`}>{text}</p>

/** A collection's handle from its page link (`/collections/mice` → `mice`). */
const handleFromUrl = (url: string | undefined) => url?.match(/\/collections\/([^/?#]+)/)?.[1] ?? ''

/**
 * A grid's products by its source: a collection's (or the newest), the page product's
 * collection without the product itself (Related; on the cart page, what is not in the cart), or the shopper's Recently viewed (none in the
 * editor, which has no shopper).
 */
async function gridProducts(
  props: Record<string, unknown>,
  metadata: SectionMetadata | undefined,
  options: Options,
): Promise<CardProduct[]> {
  const limit = clampLimit(props.limit)
  // Only a card that scrubs through more than two pictures asks for more of them.
  const wanted = picturesWanted(props.content)
  const pictures = wanted > 2 ? { pictures: wanted } : {}
  const load = (collectionHandle: string | undefined, n = limit) =>
    options.loadProducts
      ? options.loadProducts({ collectionHandle, limit: n, ...pictures }).catch(() => [])
      : Promise.resolve([])
  if (props.source === 'recent') {
    const product = metadata?.product
    const seen = options.loadRecentlyViewed
      ? await options.loadRecentlyViewed(limit + 1).catch(() => [])
      : []
    return seen.filter((p) => p.handle !== product?.handle).slice(0, limit)
  }
  if (props.source === 'picked') {
    const handles = pickedHandles(props.products).slice(0, limit)
    const found = await Promise.all(
      handles.map((h) => options.loadProduct?.(h).catch(() => null) ?? null),
    )
    return found.filter((p): p is CardProduct => Boolean(p))
  }
  const own = metadata?.product?.id
  const closest = props.source === 'closest'
  if ((props.source === 'recommended' || closest) && own && options.loadProducts) {
    const found = await options
      .loadProducts({
        limit: limit + 1,
        ...pictures,
        relatedTo: own,
        ...(closest ? { inStock: true } : {}),
      })
      .catch(() => [])
    return found.filter((p) => p.id !== own).slice(0, limit)
  }
  // On a page with no product, "Related" has only the store's products to go by.
  if (props.source === 'related' || props.source === 'recommended' || closest) {
    const product = metadata?.product
    // On the cart page: the newest products that are not in the cart yet.
    const inCart = new Set(product ? [] : metadata?.cartView?.lines.map((l) => l.productHandle))
    const found = await load(
      handleFromUrl(product?.collection?.url) || undefined,
      Math.min(limit + 1 + inCart.size, 24),
    )
    return found.filter((p) => p.id !== product?.id && !inCart.has(p.handle)).slice(0, limit)
  }
  const handle = typeof props.collectionHandle === 'string' ? props.collectionHandle.trim() : ''
  return load(handle || undefined)
}

/** A picked list as saved: product handles with commas between. */
const pickedHandles = (value: unknown): string[] =>
  (typeof value === 'string' ? value.split(',') : []).map((h) => h.trim()).filter(Boolean)

const clampLimit = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(24, Math.max(1, Math.round(n))) : 4

export function blocksCommerceLeaves(options: Options): Record<string, ComponentConfig> {
  const collectionList = collectionListOf(options.loadCollectionList)
  return {
    ...blocksCardBlocks(options),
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
              ['neutral', sc.fields.statusNeutral],
              ['success', sc.fields.statusSuccess],
              ['accent', sc.fields.statusAccent],
              ['pill', sc.fields.badgePill],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { text: sc.defaults.badge, variant: 'default', ...leafDefaults(false) },
      ({ puck, id, text, variant }) => (
        <BlocksBadge
          blockId={designId(puck, id)}
          text={(text as string) ?? ''}
          variant={variant as BadgeVariant}
        />
      ),
    ),
    BlocksProductGrid: block(
      'BlocksProductGrid',
      {
        fields: {
          // Added later: older grids read as a collection's products.
          source: inSection(
            sc.fields.products,
            choice(cc.fields.source, [
              ['collection', cc.fields.collection],
              ['recommended', cc.fields.recommended],
              ['closest', cc.fields.closest],
              ['related', cc.fields.related],
              ['picked', cc.fields.picked],
              ['recent', cc.fields.recent],
            ]),
          ),
          collectionHandle: inSection(sc.fields.products, {
            type: 'text',
            label: sc.fields.collection,
            collectionPicker: true,
            visibleIf: { field: 'source', is: 'collection' },
          }),
          // Added later with no default, as the two sources before it.
          products: inSection(sc.fields.products, {
            type: 'text',
            label: sc.fields.products,
            productsPicker: true,
            visibleIf: { field: 'source', is: 'picked' },
          }),
          limit: inSection(sc.fields.products, {
            type: 'number',
            label: sc.fields.limit,
            min: 1,
            max: 24,
          }),
          layout: L(
            segments(sc.fields.layout, [
              ['grid', sc.fields.grid],
              ['carousel', sc.fields.carousel],
              ['row', sc.fields.row],
            ]),
          ),
          columns: L({ type: 'number', label: sc.fields.columns, min: 2, max: 6 }),
          // A carousel and a row scroll sideways on a phone already.
          phoneColumns: L({
            ...phoneLayout(sc.fields.phoneColumns),
            visibleIf: { field: 'layout', is: 'grid' },
          }),
          gap: inSection(S.layout, px(sc.fields.gap, 96)),
          rowGap: inSection(S.layout, px(sc.fields.rowGap, 96)),
          // Added later with no default: a grid saved before it keeps its gap.
          phoneGap: inSection(S.layout, px(sc.fields.phoneGap, 96)),
          evenRows: L(yesNo(sc.fields.evenRows)),
          numbered: L({ ...yesNo(sc.fields.numbered), visibleIf: { field: 'layout', is: 'grid' } }),
          // The grid's card: one Product card whose blocks repeat for every product.
          content: { type: 'slot', label: sc.fields.card, allow: ['BlocksProductCard'] },
        },
      },
      {
        source: 'collection',
        collectionHandle: '',
        limit: 4,
        layout: 'grid',
        columns: 4,
        phoneColumns: '2',
        gap: 24,
        rowGap: 0,
        evenRows: false,
        content: defaultGridCard(),
      },
      ({
        puck,
        id,
        resolved,
        content,
        hasCard,
        limit,
        layout,
        columns,
        phoneColumns,
        gap,
        rowGap,
        phoneGap,
        evenRows,
        numbered,
      }) => {
        const products = (resolved as CardProduct[] | undefined) ?? []
        const editing = isEditing(puck)
        if (products.length === 0 && !editing) return null
        return (
          <div data-block-id={designId(puck, id)} className="w-full">
            <BlocksProductGrid
              content={content}
              hasCard={hasCard !== false}
              products={products}
              layout={layout as ProductGridLayout}
              columns={columns as number}
              phoneColumns={phoneLayoutOf(phoneColumns)}
              gap={gap as number}
              rowGap={(rowGap as number) || undefined}
              phoneGap={phoneGap as number | undefined}
              evenRows={evenRows === true}
              numbered={numbered === true}
              placeholders={editing ? clampLimit(limit) : 0}
              editing={editing}
            />
            {products.length === 0 ? <Hint text={sc.hints.noProducts} /> : null}
          </div>
        )
      },
      {
        resolveData: async ({ props: saved }, params) => {
          // A grid saved with the fixed card gets the card tree (same ids on every load).
          const props = migrateGridCard(saved)
          const resolved = await gridProducts(
            props,
            (params as { metadata?: SectionMetadata } | undefined)?.metadata,
            options,
          )
          const hasCard = Array.isArray(props.content) && props.content.length > 0
          return {
            props: { ...props, resolved, hasCard },
            readOnly: { resolved: true, hasCard: true },
          }
        },
      },
    ),
    BlocksCollectionCard: block(
      'BlocksCollectionCard',
      {
        fields: {
          collectionHandle: C({
            type: 'text',
            label: sc.fields.collection,
            collectionPicker: 'pick',
          }),
          ratio: L(
            segments(sc.fields.ratio, [
              ['square', sc.fields.square],
              ['portrait', sc.fields.portrait],
              ['landscape', sc.fields.landscape],
            ]),
          ),
          textPosition: L(
            segments(sc.fields.textPosition, [
              ['below', sc.fields.below],
              ['overlay', sc.fields.onPicture],
            ]),
          ),
          showCount: L(yesNo(sc.fields.showProductCount)),
        },
      },
      // `fallback`: with no collection chosen, the store's Nth (a new Collection list's cards).
      {
        collectionHandle: '',
        fallback: 0,
        ratio: 'portrait',
        textPosition: 'below',
        showCount: true,
      },
      ({ puck, resolved, ratio, textPosition, showCount }) => {
        const collection = (resolved as CardCollection | null | undefined) ?? null
        if (!collection && !isEditing(puck)) return null
        return (
          <div className="w-full">
            <BlocksCollectionCard
              collection={collection}
              ratio={ratio as CardRatio}
              textPosition={textPosition as CollectionTextPosition}
              showCount={showCount !== false}
            />
            {collection ? null : <Hint text={sc.hints.pickCollection} />}
          </div>
        )
      },
      {
        resolveData: async ({ props }) => {
          const handle =
            typeof props.collectionHandle === 'string' ? props.collectionHandle.trim() : ''
          const nth = typeof props.fallback === 'number' ? Math.round(props.fallback) : 0
          let resolved: CardCollection | null = null
          if (handle && options.loadCollections)
            resolved = (await options.loadCollections([handle]).catch(() => []))[0] ?? null
          else if (!handle && nth > 0) resolved = (await collectionList())[nth - 1] ?? null
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  }
}
