/**
 * The collection and search pages (our own `MainCollection` and `MainSearch` under the theme's
 * `snippets/revamp-collection.liquid`) and the related collections row under a collection.
 *
 * Both list products the same way: filters in a card that stays in view beside a line of chips
 * and Sort by, then the cards, two across on a phone, three beside the filters and four on a very
 * wide screen. Under 64rem the filters are behind a button in that line (live has none at all
 * between a phone and 61.875rem).
 */
import { type Ctx, type LiquidProps, type Node, para, scheme, space, title } from './kit'
import { productCard } from './product-card'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Filters, chips, sort, cards and pages. The search page also says how many. */
function listing(ctx: Ctx, p: LiquidProps, { search }: { search: boolean }): Node {
  const { n } = ctx
  const filters = p.showFilters !== false
  const results = n(
    'BlocksGroup',
    { _name: 'Results', width: 'fill', mobileWidth: 'fill', gap: 24 },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Toolbar',
          direction: 'row',
          justify: 'between',
          align: 'center',
          wrap: true,
          stackOnPhone: false,
          mobileWidth: 'fill',
          gap: 12,
        },
        [
          ...(filters
            ? [
                n('BlocksGroup', { _name: 'Filters button', showOn: 'phoneTablet' }, [
                  n('BlocksFacetFilters', { layout: 'drawer', look: 'card', width: 'fit' }),
                ]),
              ]
            : []),
          ...(search ? [n('BlocksProductCount', { look: 'short' })] : []),
          n('BlocksActiveFilters', { look: 'soft' }),
          ...(p.showSort !== false ? [n('BlocksSortSelect', { look: 'menu' })] : []),
        ],
      ),
      n(
        'BlocksResultsGrid',
        { columns: 3, wideColumns: 4, phoneColumns: '2', gap: 16, phoneGap: 8 },
        [productCard(ctx, { showFrom: search, button: !search })],
      ),
      n('BlocksEmptyState', { when: 'filtered', box: 'solid', side: 'left', gap: 8 }, [
        n('BlocksHeading', {
          text: 'No products match these filters',
          size: 'h3',
          look: 'cardName',
        }),
        n('BlocksText', { body: para('Try removing a filter or two.'), look: 'lead' }),
        n('BlocksActiveFilters', { look: 'clear' }),
      ]),
      n('BlocksPagination', { look: 'squares' }),
    ],
  )
  return filters
    ? n('KitColumns', { columns: 2, ratio: 'filters', gap: 24 }, [
        n(
          'BlocksGroup',
          { _name: 'Filters', width: 'fill', mobileWidth: 'fill', showOn: 'computer' },
          [n('BlocksFacetFilters', { layout: 'sidebar', look: 'card' })],
        ),
        results,
      ])
    : results
}

export function mainCollection(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return n(
    'BlocksMainCollection',
    {
      direction: 'column',
      align: 'stretch',
      contentWidth: 'wide',
      gap: 12,
      paddingTop: 40,
      paddingBottom: 64,
    },
    [
      ...(p.showBreadcrumbs === false ? [] : [n('KitProductTrail')]),
      n(
        'BlocksGroup',
        { _name: 'Collection', width: 'fill', mobileWidth: 'fill', gap: 24, phoneGap: 16 },
        [
          n('BlocksCollectionBanner', {
            look: 'panel',
            showCount: true,
            showDescription: p.showDescription !== false,
            showImage: p.showImage === true,
          }),
          n('BlocksEmptyState', { when: 'results', box: 'none' }, [
            listing(ctx, p, { search: false }),
          ]),
          n('BlocksEmptyState', { when: 'nothing', box: 'solid', side: 'left', gap: 8 }, [
            n('BlocksHeading', {
              text: 'Nothing in this collection yet',
              size: 'h3',
              look: 'cardName',
            }),
            n('BlocksText', { body: para('Have a look at everything we stock.'), look: 'lead' }),
            n('BlocksButton', {
              variant: 'quiet',
              label: 'Browse collections',
              href: '/collections',
            }),
          ]),
        ],
      ),
    ],
  )
}

export function mainSearch(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return n(
    'BlocksMainSearch',
    {
      direction: 'column',
      align: 'stretch',
      contentWidth: 'wide',
      gap: 32,
      paddingTop: { mobile: 40, tablet: 48, desktop: 48 },
      paddingBottom: { mobile: 40, tablet: 48, desktop: 48 },
    },
    [
      n('BlocksGroup', { _name: 'Search', width: 'fill', mobileWidth: 'fill', gap: 24 }, [
        title(ctx, 'Search', { size: 'h1' }),
        n('BlocksSearchBox', { look: 'field' }),
      ]),
      n('BlocksEmptyState', { when: 'start', box: 'none', side: 'left', gap: 8 }, [
        n('BlocksHeading', { text: 'What are you looking for?', size: 'h3', look: 'cardName' }),
        n('BlocksText', {
          body: para('Search by product name, type, brand or SKU.'),
          look: 'lead',
        }),
      ]),
      n('BlocksEmptyState', { when: 'nothing', box: 'solid', side: 'left', gap: 8 }, [
        n('BlocksProductCount', { look: 'large' }),
        n('BlocksText', {
          body: para('Check the spelling or try a more general word.'),
          look: 'lead',
        }),
        n('BlocksButton', { variant: 'quiet', label: 'Browse collections', href: '/collections' }),
      ]),
      n('BlocksEmptyState', { when: 'results', box: 'none' }, [listing(ctx, p, { search: true })]),
    ],
  )
}

/** The theme draws nothing until collections are picked, so the section starts hidden then. */
export function relatedCollections(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const handles = (p.blocks ?? []).map((b) => text(b.settings.collection)).filter(Boolean)
  const heading = text(p.heading)
  const section = n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 24,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 64),
      paddingBottom: space(p.padding_bottom, 64),
    },
    [
      ...(heading ? [title(ctx, heading, { look: 'tightSmall' })] : []),
      n(
        'BlocksGrid',
        { columns: 4, phoneColumns: '2', gap: 16 },
        (handles.length > 0 ? handles : ['', '', '', '']).map((collectionHandle) =>
          n('BlocksCollectionCard', { collectionHandle, ratio: 'square' }),
        ),
      ),
    ],
  )
  if (handles.length === 0) section.props._hidden = true
  return section
}
