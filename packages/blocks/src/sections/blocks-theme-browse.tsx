import BlocksBrowseBanner from '../components/blocks-theme/blocks-browse-banner'
import BlocksBrowseChips from '../components/blocks-theme/blocks-browse-chips'
import BlocksBrowseCount from '../components/blocks-theme/blocks-browse-count'
import BlocksBrowseFilters, {
  type FiltersLayout,
} from '../components/blocks-theme/blocks-browse-filters'
import BlocksBrowsePages, { type PagingStyle } from '../components/blocks-theme/blocks-browse-pages'
import BlocksBrowseSort from '../components/blocks-theme/blocks-browse-sort'
import { EMPTY, FILTERS_WIDE } from '../components/blocks-theme/blocks-browse-styles'
import BlocksCardHint from '../components/blocks-theme/blocks-card-hint'
import BlocksProductGrid from '../components/blocks-theme/blocks-product-grid'
import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksBrowseContent as bc } from '../data/blocks-theme-browse'
import { asSlot } from '../slot-types'
import type { BlocksBrowseView } from '../types'
import { defaultGridCard } from './blocks-theme-card'
import {
  block,
  C,
  designId,
  inSection,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  type PuckProp,
  phoneLayout,
  phoneLayoutOf,
  px,
  S,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  slot,
  yesNo,
} from './blocks-theme-fields'
import { type Configs, nodeOf } from './blocks-theme-page'
import type { SectionMetadata } from './dynamic'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme collection page, search results, filters, sort, paging
 * WHAT:  The listing blocks the Blocks theme's collection and search pages are built from:
 *        Collection banner, Product count, Sort, Filters (sidebar on a computer, a sheet on a
 *        phone), Active filters, Results grid (the Product card tree for every product), Paging
 *        (numbers or Load more) and Empty state (a group shown only when nothing matches). They
 *        read the route's listing (`metadata.browseView`, built by the storefront from its own
 *        loaders); the Collection page section lays them out.
 * WHERE: `./blocks-theme.tsx` merges these in; `./blocks-theme-search.tsx` reuses them.
 */

const viewOf = (puck: PuckProp | undefined) =>
  (puck?.metadata as SectionMetadata | undefined)?.browseView

/** A listing block's body: drawn with the page's listing, a hint in the editor without one. */
const withView = (
  puck: PuckProp | undefined,
  draw: (view: BlocksBrowseView, editing: boolean) => React.ReactNode,
) => {
  const view = viewOf(puck)
  const editing = isEditing(puck)
  if (view) return draw(view, editing)
  return editing ? <BlocksCardHint text={bc.hints.noListing} /> : null
}

function browseLeaves(): Configs {
  return {
    BlocksCollectionBanner: block(
      'BlocksCollectionBanner',
      {
        fields: {
          showTitle: C(yesNo(bc.fields.showTitle)),
          showDescription: C(yesNo(bc.fields.showDescription)),
          showImage: C(yesNo(bc.fields.showImage)),
          ...leafLayout(false),
        },
      },
      {
        showTitle: true,
        showDescription: true,
        showImage: true,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({ puck, showTitle, showDescription, showImage }) =>
        withView(puck, (view) => (
          <BlocksBrowseBanner
            view={view}
            showTitle={showTitle !== false}
            showDescription={showDescription !== false}
            showImage={showImage !== false}
          />
        )),
    ),
    BlocksProductCount: block(
      'BlocksProductCount',
      { fields: { ...leafLayout(false) } },
      { ...leafDefaults(false) },
      ({ puck }) => withView(puck, (view) => <BlocksBrowseCount view={view} />),
    ),
    BlocksSortSelect: block(
      'BlocksSortSelect',
      { fields: { ...leafLayout(false) } },
      { ...leafDefaults(false) },
      ({ puck }) =>
        withView(puck, (view, editing) => <BlocksBrowseSort view={view} editing={editing} />),
    ),
    BlocksFacetFilters: block(
      'BlocksFacetFilters',
      {
        fields: {
          // Added later with no defaults: `unset` is how a block saved before them draws.
          layout: C({
            ...segments(bc.fields.filtersLayout, [
              ['sidebar', bc.fields.sidebar],
              ['bar', bc.fields.topBar],
              ['drawer', bc.fields.drawer],
            ]),
            sketches: 'filters',
          }),
          showSort: C({ ...yesNo(bc.fields.sortMenu), unset: false }),
          showCounts: C({ ...yesNo(bc.fields.counts), unset: true }),
          swatches: C({ ...yesNo(bc.fields.swatches), unset: false, linkAfter: 'filters' }),
          heading: C({ type: 'text', label: bc.fields.heading }),
          ...leafLayout(false),
        },
      },
      { heading: bc.ui.filters, ...leafDefaults(false), width: 'fill' },
      ({ puck, heading, layout, showSort, showCounts, swatches }) =>
        withView(puck, (view, editing) => (
          <BlocksBrowseFilters
            view={view}
            editing={editing}
            heading={heading as string}
            layout={layout as FiltersLayout | undefined}
            showSort={showSort === true}
            showCounts={showCounts !== false}
            swatches={swatches === true}
          />
        )),
    ),
    BlocksActiveFilters: block(
      'BlocksActiveFilters',
      { fields: { ...leafLayout(false) } },
      { ...leafDefaults(false) },
      ({ puck }) => withView(puck, (view) => <BlocksBrowseChips view={view} />),
    ),
    BlocksResultsGrid: block(
      'BlocksResultsGrid',
      {
        fields: {
          columns: L({ type: 'number', label: bc.fields.columns, min: 2, max: 6 }),
          phoneColumns: L(phoneLayout(bc.fields.phoneColumns)),
          gap: inSection(S.layout, px(bc.fields.gap, 96)),
          content: { type: 'slot', label: bc.fields.card, allow: ['BlocksProductCard'] },
        },
      },
      { columns: 3, phoneColumns: '2', gap: 24, content: defaultGridCard() },
      ({ puck, id, content, columns, phoneColumns, gap }) => {
        const view = viewOf(puck)
        const editing = isEditing(puck)
        if (!view && !editing) return null
        return (
          <div data-block-id={designId(puck, id)} className="w-full" data-slot="results-grid">
            <BlocksProductGrid
              content={content}
              hasCard
              products={view?.products ?? []}
              columns={columns as number}
              phoneColumns={phoneLayoutOf(phoneColumns)}
              gap={gap as number}
              placeholders={editing && !view ? 6 : 0}
              editing={editing}
            />
          </div>
        )
      },
    ),
    BlocksPagination: block(
      'BlocksPagination',
      {
        fields: {
          look: C(
            segments(bc.fields.style, [
              ['numbers', bc.fields.numbers],
              ['button', bc.fields.button],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { look: 'numbers', ...leafDefaults(false), width: 'fill' },
      ({ puck, look }) =>
        withView(puck, (view) => <BlocksBrowsePages view={view} look={look as PagingStyle} />),
    ),
    BlocksEmptyState: block(
      'BlocksEmptyState',
      { fields: { content: slot } },
      { content: [] },
      ({ puck, content }) => {
        const meta = puck?.metadata as SectionMetadata | undefined
        const editing = isEditing(puck)
        const Content = asSlot(content)
        // Something to list: a listing with products, or a cart with items. Null: neither here.
        const has = meta?.browseView
          ? meta.browseView.total > 0
          : meta?.cartView
            ? meta.cartView.lines.length > 0
            : null
        // Over the editor's sample cart both are drawn, so the empty state can still be designed.
        const sample = editing && meta?.cartView?.sample === true
        if (has === true && !sample)
          return editing ? <BlocksCardHint text={bc.hints.empty} /> : null
        if (has === null && !editing) return null
        return (
          <div className={EMPTY.root} data-slot="empty-state">
            {sample ? <BlocksCardHint text={bc.hints.empty} /> : null}
            <Content className="flex flex-col items-center gap-3" minEmptyHeight={64} />
          </div>
        )
      },
    ),
  }
}

/** The listing blocks and the Collection page section built over them. */
export function blocksBrowseSections(leaves: Configs): Configs {
  const own = browseLeaves()
  const node = nodeOf({ ...leaves, ...own })
  const empty = () =>
    node('BlocksEmptyState', {
      content: [
        node('BlocksHeading', { text: bc.defaults.emptyHeading, size: 'h3', alignment: 'center' }),
        node('BlocksText', { body: bc.defaults.emptyText, alignment: 'center' }),
        node('BlocksButton', { label: bc.defaults.emptyButton, href: '/collections/all' }),
      ],
    })
  return {
    ...own,
    BlocksMainCollection: block(
      'BlocksMainCollection',
      { ...sectionGroupShape({ animation: false }), padding: false },
      {
        ...SECTION_GROUP_DEFAULTS,
        gap: 32,
        paddingTop: 40,
        paddingBottom: 64,
        content: [
          node('BlocksCollectionBanner'),
          node('BlocksGroup', {
            _name: 'Toolbar',
            direction: 'row',
            justify: 'between',
            align: 'center',
            wrap: true,
            stackOnPhone: false,
            gap: 12,
            content: [node('BlocksProductCount'), node('BlocksSortSelect')],
          }),
          node('BlocksGroup', {
            _name: 'Product grid',
            direction: 'row',
            align: 'start',
            gap: 40,
            content: [
              node('BlocksGroup', {
                _name: 'Filters',
                width: 'fill',
                mobileWidth: 'fill',
                maxWidth: 260,
                content: [node('BlocksFacetFilters')],
              }),
              node('BlocksGroup', {
                _name: 'Results',
                width: 'fill',
                mobileWidth: 'fill',
                gap: 24,
                content: [
                  node('BlocksActiveFilters'),
                  node('BlocksResultsGrid'),
                  empty(),
                  node('BlocksPagination'),
                ],
              }),
            ],
          }),
        ],
      },
      ({ puck, ...p }) => {
        if (!viewOf(puck) && !isEditing(puck)) return null
        return (
          <BlocksSectionFrame
            {...(p as unknown as BlocksSectionFrameProps)}
            as="section"
            slot="blocks-main-collection"
            className={FILTERS_WIDE}
          />
        )
      },
      {},
      true,
    ),
  }
}
