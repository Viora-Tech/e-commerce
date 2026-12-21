import type { ArticleLoader } from './blog-posts-block'
import type { AccessoriesLoader } from './components/blocks-kit/product-page/kit-add-ons'
import type { MarketsLoader } from './sections/blocks-kit-chrome'
import type { ProductDetailLoader } from './sections/blocks-kit-product'
import type { ProductCountLoader } from './sections/blocks-kit-store'
import type {
  BlocksBrandLoader,
  BlocksMenuLoader,
  BlocksPoliciesLoader,
} from './sections/blocks-theme'
import type { RichtextExtensions } from './sections/inline-fields'
import type { CollectionLoader, SingleProductLoader } from './sections/library'
import type { CardCollection, CardProduct, ReviewsLoader } from './types'

/**
 * How a block gets product data. The storefront supplies a database-backed
 * loader; the admin editor supplies one that calls the API. Blocks never
 * fetch on their own, so server rendering stays synchronous.
 */
export type ProductLoader = (query: {
  productType?: string | undefined
  /** Set by the collection block; the loader reads membership rather than type. */
  collectionHandle?: string | undefined
  limit: number
  /** Pictures per product, for a card that scrubs through more than the usual two. */
  pictures?: number | undefined
  relatedTo?: string | undefined
  /** With `relatedTo`: only the closest matches that are in stock. */
  inStock?: boolean | undefined
}) => Promise<CardProduct[]>

/** What `createBlocksConfig` (`./puck-config.tsx`) takes beside the product loader. */
export type BlocksConfigOptions = {
  /**
   * Extra Tiptap extensions for the long-form richtext fields (Rich text, Text). The admin
   * passes its image node so pictures in that copy survive editing; the storefront leaves it out.
   */
  richtextExtensions?: RichtextExtensions | undefined
  /** Posts for the "Blog posts" block; without it the block renders nothing. */
  loadArticles?: ArticleLoader | undefined
  /** Collections for the collection list section. */
  loadCollections?: CollectionLoader | undefined
  /** One product for the featured product section. */
  loadProduct?: SingleProductLoader | undefined
  /** Every collection, in the store's order (the Blocks theme's Collection card). */
  loadCollectionList?: (() => Promise<CardCollection[]>) | undefined
  /** The shopper's recently viewed products (a Blocks Product grid showing them). */
  loadRecentlyViewed?: ((limit: number) => Promise<CardProduct[]>) | undefined
  /** Published reviews for the Reviews app's sections; without it they draw nothing. */
  loadReviews?: ReviewsLoader | undefined
  /**
   * A collection's products in stock, or all of them (the Blocks kit's Product count). Without
   * it the count comes from `loadProducts` (at most 250) or `loadCollections`.
   */
  loadProductCount?: ProductCountLoader | undefined
  /** One product with its variants and pictures, for the kit's Product block. */
  loadProductDetail?: ProductDetailLoader | undefined
  /** What to tick along with the page's product, for the kit's Accessories block. */
  loadAccessories?: AccessoriesLoader | undefined
  /**
   * The store's opt-in theme packs (`store.apps.settings.core.themePacks`). Only decides which
   * sections the Add menu offers (`sectionCategories`); every section still renders.
   */
  themePacks?: readonly string[] | undefined
  /** One store menu's links, for the Blocks theme's Menu block. */
  loadMenu?: BlocksMenuLoader | undefined
  /** The store's name and logo, for the Blocks theme's Logo and Copyright blocks. */
  loadBrand?: BlocksBrandLoader | undefined
  /** The store's policy pages, for a Menu block that lists them. */
  loadPolicies?: BlocksPoliciesLoader | undefined
  /** The countries the store sells to, for the kit's Country picker. */
  loadMarkets?: MarketsLoader | undefined
}
