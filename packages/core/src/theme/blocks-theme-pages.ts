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

/** The Cart page: title, the contents while the cart has items, the empty state (`blocks-theme-cart.tsx`). */
function mainCart(): StoredBlock {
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
            { _name: 'Lines', width: 'fill', mobileWidth: 'fill', gap: 24 },
            [
              node('BlocksCartLines', `${c}-lines`, { width: 'fill' }),
              node('BlocksCartNote', `${c}-note`, { width: 'fill' }),
            ],
          ),
          node(
            'BlocksGroup',
            `${c}-summary`,
            {
              _name: 'Summary',
              width: 'fill',
              mobileWidth: 'fill',
              maxWidth: 400,
              gap: 16,
              borderStyle: 'solid',
              padding: { top: 24, bottom: 24, left: 24, right: 24 },
            },
            [
              node('BlocksFreeShipping', `${c}-free`, { width: 'fill' }),
              node('BlocksCartSummary', `${c}-totals`, { width: 'fill' }),
              node('BlocksCheckoutButton', `${c}-checkout`, { width: 'fill' }),
            ],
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

/** The Search page: heading and box, then the listing blocks (`blocks-theme-search.tsx`). */
function mainSearch(): StoredBlock {
  const c = 'blocks-search'
  const card = node('BlocksProductCard', `${c}-card`, {}, [
    node('BlocksCardImage', `${c}-card-image`),
    node('BlocksCardBadge', `${c}-card-badge`),
    node('BlocksGroup', `${c}-card-details`, { _name: 'Details', gap: 4 }, [
      node('BlocksCardTitle', `${c}-card-title`),
      node('BlocksCardPrice', `${c}-card-price`),
      node('BlocksCardRating', `${c}-card-rating`),
    ]),
  ])
  return node('BlocksMainSearch', `${c}-main`, { gap: 32, paddingTop: 40, paddingBottom: 64 }, [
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
            node('BlocksResultsGrid', `${c}-grid`, {}, [card]),
            node('BlocksEmptyState', `${c}-empty`, {}, [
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
  ])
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
