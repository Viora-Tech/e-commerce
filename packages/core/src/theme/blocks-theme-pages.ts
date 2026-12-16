/**
 * SOURCE OF TRUTH: the Blocks theme's resource templates (product, collection, cart, search) when
 * the theme has no stored row for them. WHAT each is one Blocks main section as a tree of groups
 * and blocks with fixed ids, so Layers shows the tree and a click on the canvas finds its block.
 * Only the settings that differ from each block's defaults are written; the editor and the
 * storefront fill the rest from the blocks' Puck defaults. WHY a Blocks theme should open its
 * product page as blocks, not the older fixed "Product information". Pure: no database.
 */
import type { StoredBlock } from './nested-blocks'
import type { TemplateData, TemplateKey } from './templates-data'

const node = (
  type: string,
  id: string,
  props: Record<string, unknown> = {},
  content?: StoredBlock[],
): StoredBlock => ({ type, props: { ...props, id, ...(content ? { content } : {}) } })

const text = (id: string, body: string) => node('BlocksText', id, { body })

/** Product information: the gallery half and the details half (`blocks-theme-product.tsx`). */
function mainProduct(): StoredBlock {
  const p = 'blocks-product'
  const row = (key: string, title: string, body: string) =>
    node('KitAccordionItem', `${p}-row-${key}`, { title, open: false }, [
      text(`${p}-row-${key}-text`, body),
    ])
  return node(
    'BlocksMainProduct',
    `${p}-main`,
    { direction: 'row', align: 'start', gap: 48, paddingTop: 32, paddingBottom: 64 },
    [
      node('BlocksGroup', `${p}-media`, { _name: 'Media', width: 'fill', mobileWidth: 'fill' }, [
        node('BlocksProductGallery', `${p}-gallery`, { width: 'fill' }),
      ]),
      node(
        'BlocksGroup',
        `${p}-details`,
        { _name: 'Details', width: 'fill', mobileWidth: 'fill', gap: 20 },
        [
          node('BlocksProductTitle', `${p}-title`),
          node('BlocksProductRating', `${p}-rating`),
          node('BlocksProductPrice', `${p}-price`),
          node('BlocksVariantPicker', `${p}-variants`, { width: 'fill' }),
          node('BlocksStockNote', `${p}-stock`),
          node('BlocksBuyButtons', `${p}-buy`, { width: 'fill' }),
          node('BlocksDeliveryEstimate', `${p}-delivery`, { width: 'fill' }),
          node('BlocksProductDescription', `${p}-description`),
          node('KitAccordion', `${p}-rows`, {}, [
            row(
              'shipping',
              'Shipping',
              '<p>Orders leave within a day and reach most of India in 2 to 5 days. Free shipping on prepaid orders.</p>',
            ),
            row(
              'returns',
              'Returns',
              '<p>Changed your mind? Return unused items within 7 days of delivery for a full refund.</p>',
            ),
            row(
              'care',
              'Care',
              '<p>Wipe with a soft dry cloth. Keep away from water and direct heat.</p>',
            ),
          ]),
          node('BlocksProductShare', `${p}-share`),
        ],
      ),
    ],
  )
}

/** The Collection page: banner, toolbar, filters beside the results (`blocks-theme-browse.tsx`). */
function mainCollection(): StoredBlock {
  const c = 'blocks-collection'
  const card = node('BlocksProductCard', `${c}-card`, {}, [
    node('BlocksCardImage', `${c}-card-image`),
    node('BlocksCardBadge', `${c}-card-badge`),
    node('BlocksGroup', `${c}-card-details`, { _name: 'Details', gap: 4 }, [
      node('BlocksCardTitle', `${c}-card-title`),
      node('BlocksCardPrice', `${c}-card-price`),
      node('BlocksCardRating', `${c}-card-rating`),
      node('BlocksCardSwatches', `${c}-card-swatches`),
    ]),
  ])
  return node('BlocksMainCollection', `${c}-main`, { gap: 32, paddingTop: 40, paddingBottom: 64 }, [
    node('BlocksCollectionBanner', `${c}-banner`, { width: 'fill' }),
    node(
      'BlocksGroup',
      `${c}-toolbar`,
      {
        _name: 'Toolbar',
        direction: 'row',
        justify: 'between',
        align: 'center',
        wrap: true,
        stackOnPhone: false,
        gap: 12,
      },
      [node('BlocksProductCount', `${c}-count`), node('BlocksSortSelect', `${c}-sort`)],
    ),
    node(
      'BlocksGroup',
      `${c}-listing`,
      { _name: 'Product grid', direction: 'row', align: 'start', gap: 40 },
      [
        node(
          'BlocksGroup',
          `${c}-filters`,
          { _name: 'Filters', width: 'fill', mobileWidth: 'fill', maxWidth: 260 },
          [node('BlocksFacetFilters', `${c}-facets`, { width: 'fill' })],
        ),
        node(
          'BlocksGroup',
          `${c}-results`,
          { _name: 'Results', width: 'fill', mobileWidth: 'fill', gap: 24 },
          [
            node('BlocksActiveFilters', `${c}-active`),
            node('BlocksResultsGrid', `${c}-grid`, {}, [card]),
            node('BlocksEmptyState', `${c}-empty`, {}, [
              node('BlocksHeading', `${c}-empty-heading`, {
                text: 'No products here yet',
                size: 'h3',
                alignment: 'center',
              }),
              text(
                `${c}-empty-text`,
                '<p>Try another filter, or have a look at everything we stock.</p>',
              ),
              node('BlocksButton', `${c}-empty-button`, {
                label: 'Shop all',
                href: '/collections/all',
              }),
            ]),
            node('BlocksPagination', `${c}-pages`, { width: 'fill' }),
          ],
        ),
      ],
    ),
  ])
}

/** What a saved or untouched cart summary has always held, in its order. */
function cartSummary(): StoredBlock[] {
  const c = 'blocks-cart'
  return [
    node('BlocksFreeShipping', `${c}-free`, { width: 'fill' }),
    node('BlocksCartSummary', `${c}-totals`, { width: 'fill' }),
    node('BlocksCheckoutButton', `${c}-checkout`, { width: 'fill' }),
  ]
}

/** The Cart page: title, the contents while the cart has items, the empty state (`blocks-theme-cart.tsx`). */
function mainCart(summary: StoredBlock[] = cartSummary()): StoredBlock {
  const c = 'blocks-cart'
  return node('BlocksMainCart', `${c}-main`, { gap: 32, paddingTop: 40, paddingBottom: 64 }, [
    node('BlocksCartTitle', `${c}-title`),
    node('BlocksCartContents', `${c}-contents`, {}, [
      node(
        'BlocksGroup',
        `${c}-row`,
        { _name: 'Cart', direction: 'row', align: 'start', gap: 48 },
        [
          node(
            'BlocksGroup',
            `${c}-lines-group`,
            { _name: 'Cart items', width: 'fill', mobileWidth: 'fill', gap: 24 },
            [
              node('BlocksCartLines', `${c}-lines`, { width: 'fill' }),
              node('BlocksCartNote', `${c}-note`, { width: 'fill' }),
            ],
          ),
          node(
            'BlocksGroup',
            `${c}-summary`,
            {
              _name: 'Cart summary',
              width: 'fill',
              mobileWidth: 'fill',
              maxWidth: 400,
              gap: 16,
              borderStyle: 'solid',
              padding: { top: 24, bottom: 24, left: 24, right: 24 },
            },
            summary,
          ),
        ],
      ),
    ]),
    node('BlocksEmptyState', `${c}-empty`, {}, [
      node('BlocksHeading', `${c}-empty-heading`, {
        text: 'Your cart is empty',
        size: 'h3',
        alignment: 'center',
      }),
      text(`${c}-empty-text`, '<p>Find something you love in the shop.</p>'),
      node('BlocksButton', `${c}-empty-button`, {
        label: 'Start shopping',
        href: '/collections/all',
      }),
    ]),
  ])
}

/** A product grid's one card: picture, badge, then name, price and rating. */
const gridCard = (id: string) =>
  node('BlocksProductCard', id, {}, [
    node('BlocksCardImage', `${id}-image`),
    node('BlocksCardBadge', `${id}-badge`),
    node('BlocksGroup', `${id}-details`, { _name: 'Details', gap: 4 }, [
      node('BlocksCardTitle', `${id}-title`),
      node('BlocksCardPrice', `${id}-price`),
      node('BlocksCardRating', `${id}-rating`),
    ]),
  ])

/** The Search page: heading and box, then the listing blocks (`blocks-theme-search.tsx`). */
function mainSearch(): StoredBlock {
  const c = 'blocks-search'
  return node(
    'BlocksMainSearch',
    `${c}-main`,
    { _name: 'Search results', gap: 32, paddingTop: 40, paddingBottom: 64 },
    [
      node(
        'BlocksGroup',
        `${c}-top`,
        { _name: 'Search', width: 'fill', mobileWidth: 'fill', maxWidth: 640, gap: 16 },
        [
          node('BlocksHeading', `${c}-heading`, { text: 'Search', size: 'h1' }),
          node('BlocksSearchBox', `${c}-box`, { width: 'fill' }),
        ],
      ),
      node(
        'BlocksGroup',
        `${c}-toolbar`,
        {
          _name: 'Toolbar',
          direction: 'row',
          justify: 'between',
          align: 'center',
          wrap: true,
          stackOnPhone: false,
          gap: 12,
        },
        [node('BlocksProductCount', `${c}-count`), node('BlocksSortSelect', `${c}-sort`)],
      ),
      node(
        'BlocksGroup',
        `${c}-listing`,
        { _name: 'Listing', direction: 'row', align: 'start', gap: 40 },
        [
          node(
            'BlocksGroup',
            `${c}-filters`,
            { _name: 'Filters', width: 'fill', mobileWidth: 'fill', maxWidth: 260 },
            [node('BlocksFacetFilters', `${c}-facets`, { width: 'fill' })],
          ),
          node(
            'BlocksGroup',
            `${c}-results`,
            { _name: 'Results', width: 'fill', mobileWidth: 'fill', gap: 24 },
            [
              node('BlocksActiveFilters', `${c}-active`),
              node('BlocksResultsGrid', `${c}-grid`, {}, [gridCard(`${c}-card`)]),
              node('BlocksEmptyState', `${c}-empty`, { _name: 'No results message' }, [
                node('BlocksHeading', `${c}-empty-heading`, {
                  text: 'No results',
                  size: 'h3',
                  alignment: 'center',
                }),
                text(
                  `${c}-empty-text`,
                  '<p>Check the spelling, try fewer words, or browse the shop.</p>',
                ),
                node('BlocksButton', `${c}-empty-button`, {
                  label: 'Shop all',
                  href: '/collections/all',
                }),
              ]),
              node('BlocksPagination', `${c}-pages`, { width: 'fill' }),
            ],
          ),
        ],
      ),
    ],
  )
}

/** The Blog post page: one narrow column with the post's own pieces (`blocks-theme-article.tsx`). */
function mainArticle(): StoredBlock {
  const c = 'blocks-article'
  return node('BlocksMainArticle', `${c}-main`, { gap: 24, paddingTop: 40, paddingBottom: 64 }, [
    node('BlocksArticleTitle', `${c}-title`),
    node('BlocksArticleMeta', `${c}-meta`),
    node('BlocksArticleImage', `${c}-image`, { width: 'fill' }),
    node('BlocksArticleBody', `${c}-body`, { width: 'fill' }),
    node('BlocksArticleShare', `${c}-share`),
  ])
}

/** The 404 page: words, a way back and a search box (`blocks-theme-not-found.tsx`). */
function mainNotFound(): StoredBlock {
  const c = 'blocks-not-found'
  return node(
    'BlocksMainNotFound',
    `${c}-main`,
    { align: 'center', gap: 20, paddingTop: 80, paddingBottom: 80 },
    [
      node('BlocksHeading', `${c}-heading`, {
        text: 'Page not found',
        size: 'h1',
        alignment: 'center',
      }),
      node('BlocksText', `${c}-text`, {
        body: '<p>This page has moved or no longer exists. Try a search, or go back.</p>',
        alignment: 'center',
      }),
      node('BlocksButton', `${c}-button`, { label: 'Back to shop', href: '/collections/all' }),
      node('BlocksSearchBox', `${c}-search`, { width: 'fit' }),
    ],
  )
}

/** A heading over a row of products. */
const productRow = (
  type: string,
  id: string,
  name: string,
  grid: Record<string, unknown> = {},
): StoredBlock =>
  node(type, id, { _name: name, gap: 32, paddingTop: 48, paddingBottom: 64 }, [
    node('BlocksHeading', `${id}-heading`, { text: name, size: 'h2' }),
    node('BlocksProductGrid', `${id}-grid`, { limit: 4, ...grid }, [gridCard(`${id}-card`)]),
  ])

/**
 * The pages a NEW Blocks theme stores when it is made (Figma "Editor sidebars · Shopify copy",
 * frames 82 to 85). A theme made before them has no such row and keeps drawing what it drew
 * (`MAIN`, or the older fixed section), so nothing a shopper sees moves.
 */
const START = {
  cart: () => [
    mainCart([
      node('BlocksCartSummary', 'blocks-cart-totals', { _name: 'Subtotal', width: 'fill' }),
      node('BlocksFreeShipping', 'blocks-cart-free', { width: 'fill' }),
      node('BlocksCheckoutButton', 'blocks-cart-checkout', { width: 'fill', showMethods: false }),
      node('BlocksPaymentIcons', 'blocks-cart-payments'),
    ]),
    productRow('BlocksRelatedProducts', 'blocks-cart-related', 'You may also like', {
      source: 'related',
    }),
  ],
  search: () => [mainSearch()],
  article: () => [
    mainArticle(),
    node('BlocksMorePosts', 'blocks-article-more', { gap: 32, paddingTop: 48, paddingBottom: 64 }, [
      node('BlocksHeading', 'blocks-article-more-heading', { text: 'More posts', size: 'h2' }),
      node('BlocksPostGrid', 'blocks-article-more-grid', { width: 'fill' }),
    ]),
  ],
  not_found: () => [
    mainNotFound(),
    productRow('BlocksFeaturedProducts', 'blocks-not-found-best', 'Best sellers'),
  ],
} satisfies Partial<Record<TemplateKey, () => StoredBlock[]>>

export const BLOCKS_START_PAGES = Object.keys(START) as (keyof typeof START)[]

/** The row a new Blocks theme gets for one of `BLOCKS_START_PAGES`. */
export function blocksStartPage(key: keyof typeof START): TemplateData {
  return { root: { props: {} }, content: START[key]() as TemplateData['content'], zones: {} }
}

/** Each resource template's Blocks main section; more join as they are built. */
const MAIN: Partial<Record<TemplateKey, () => StoredBlock>> = {
  product: mainProduct,
  collection: mainCollection,
  cart: mainCart,
  search: mainSearch,
}

/** The templates a Blocks theme draws as Blocks sections when it has no row for them. */
export const BLOCKS_PAGE_TEMPLATES = Object.keys(MAIN) as TemplateKey[]

/** A Blocks theme's template for `key` with no stored row; null when it has no Blocks version. */
export function blocksPageTemplate(key: TemplateKey): TemplateData | null {
  const main = MAIN[key]
  if (!main) return null
  return {
    root: { props: {} },
    content: [main() as TemplateData['content'][number]],
    zones: {},
  }
}
