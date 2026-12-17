import type { CSSProperties } from 'react'
import BlocksBrowseBanner from '../components/blocks-theme/blocks-browse-banner'
import BlocksBrowseChips from '../components/blocks-theme/blocks-browse-chips'
import BlocksBrowseCount from '../components/blocks-theme/blocks-browse-count'
import BlocksBrowseFilters, {
  type FiltersLayout,
} from '../components/blocks-theme/blocks-browse-filters'
import BlocksBrowsePages, { type PagingStyle } from '../components/blocks-theme/blocks-browse-pages'
import BlocksBrowseSort from '../components/blocks-theme/blocks-browse-sort'
import { sortHref } from '../components/blocks-theme/blocks-browse-sort-href'
import BlocksBrowseSortMenu from '../components/blocks-theme/blocks-browse-sort-menu'
import { EMPTY, FILTERS_WIDE } from '../components/blocks-theme/blocks-browse-styles'
import BlocksCardHint from '../components/blocks-theme/blocks-card-hint'
import { type EmptyWhen, emptyShows } from '../components/blocks-theme/blocks-empty-when'
import { EMPTY_BOX } from '../components/blocks-theme/blocks-listing-styles'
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
  choice,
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
          // These two added later with no default: a banner saved before them draws the same.
          look: C({
            ...segments(bc.fields.look, [
              ['plain', bc.fields.plain],
              ['panel', bc.fields.panel],
            ]),
            unset: 'plain',
          }),
          showCount: C({
            ...yesNo(bc.fields.showCount),
            unset: false,
            visibleIf: { field: 'look', is: 'panel' },
          }),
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
      ({ puck, showTitle, showDescription, showImage, look, showCount }) =>
        withView(puck, (view) => (
          <BlocksBrowseBanner
            view={view}
            showTitle={showTitle !== false}
            showDescription={showDescription !== false}
            showImage={showImage !== false}
            look={look === 'panel' ? 'panel' : 'plain'}
            showCount={showCount === true}
          />
        )),
    ),
    BlocksProductCount: block(
      'BlocksProductCount',
      {
        fields: {
          look: C({
            ...segments(bc.fields.look, [
              ['plain', bc.fields.plain],
              ['short', bc.fields.short],
              ['large', bc.fields.large],
            ]),
            unset: 'plain',
          }),
          ...leafLayout(false),
        },
      },
      { ...leafDefaults(false) },
      ({ puck, look }) =>
        withView(puck, (view) => <BlocksBrowseCount view={view} look={look as 'plain'} />),
    ),
    BlocksSortSelect: block(
      'BlocksSortSelect',
      {
        fields: {
          look: C({
            ...segments(bc.fields.look, [
              ['plain', bc.fields.plain],
              ['menu', bc.fields.menu],
            ]),
            unset: 'plain',
          }),
          ...leafLayout(false),
        },
      },
      { ...leafDefaults(false) },
      ({ puck, look }) =>
        withView(puck, (view, editing) =>
          look !== 'menu' ? (
            <BlocksBrowseSort view={view} editing={editing} />
          ) : view.sorts.length > 1 ? (
            <BlocksBrowseSortMenu
              rows={view.sorts.map((s) => ({ ...s, href: sortHref(view, s.value) }))}
              current={view.sort}
              editing={editing}
            />
          ) : null,
        ),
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
          look: C({
            ...segments(bc.fields.look, [
              ['plain', bc.fields.plain],
              ['card', bc.fields.card],
            ]),
            unset: 'plain',
          }),
          heading: C({ type: 'text', label: bc.fields.heading }),
          ...leafLayout(false),
        },
      },
      { heading: bc.ui.filters, ...leafDefaults(false), width: 'fill' },
      ({ puck, heading, layout, showSort, showCounts, swatches, look }) =>
        withView(puck, (view, editing) => (
          <BlocksBrowseFilters
            view={view}
            editing={editing}
            heading={heading as string}
            layout={layout as FiltersLayout | undefined}
            showSort={showSort === true}
            showCounts={showCounts !== false}
            swatches={swatches === true}
            look={look === 'card' ? 'card' : 'plain'}
          />
        )),
    ),
    BlocksActiveFilters: block(
      'BlocksActiveFilters',
      {
        fields: {
          look: C({
            ...segments(bc.fields.look, [
              ['pills', bc.fields.pills],
              ['soft', bc.fields.soft],
              ['clear', bc.fields.clearOnly],
            ]),
            unset: 'pills',
          }),
          ...leafLayout(false),
        },
      },
      { ...leafDefaults(false) },
      ({ puck, look }) =>
        withView(puck, (view) => <BlocksBrowseChips view={view} look={look as 'pills'} />),
    ),
    BlocksResultsGrid: block(
      'BlocksResultsGrid',
      {
        fields: {
          columns: L({ type: 'number', label: bc.fields.columns, min: 2, max: 6 }),
          phoneColumns: L(phoneLayout(bc.fields.phoneColumns)),
          gap: inSection(S.layout, px(bc.fields.gap, 96)),
          // Blank keeps the columns and gap above, as a grid saved before them.
          phoneGap: inSection(S.layout, px(bc.fields.phoneGap, 96)),
          wideColumns: L({ type: 'number', label: bc.fields.wideColumns, min: 4, max: 6 }),
          content: { type: 'slot', label: bc.fields.card, allow: ['BlocksProductCard'] },
        },
      },
      { columns: 3, phoneColumns: '2', gap: 24, content: defaultGridCard() },
      ({ puck, id, content, columns, phoneColumns, gap, phoneGap, wideColumns }) => {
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
              phoneGap={phoneGap as number | undefined}
              wideColumns={wideColumns as number | undefined}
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
              ['squares', bc.fields.squares],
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
      {
        fields: {
          // Added later with no defaults: blank is the dashed box over an empty listing or cart.
          when: C({
            ...choice(bc.fields.when, [
              ['', bc.fields.whenEmpty],
              ['nothing', bc.fields.whenNothing],
              ['filtered', bc.fields.whenFiltered],
              ['start', bc.fields.whenStart],
              ['results', bc.fields.whenResults],
            ]),
            unset: '',
          }),
          box: L({
            ...segments(bc.fields.box, [
              ['dashed', bc.fields.boxDashed],
              ['solid', bc.fields.boxSolid],
              ['none', bc.fields.boxNone],
            ]),
            unset: 'dashed',
          }),
          side: L({
            ...segments(bc.fields.side, [
              ['center', bc.fields.center],
              ['left', bc.fields.left],
            ]),
            unset: 'center',
          }),
          gap: L(px(bc.fields.gap, 96)),
          content: slot,
        },
      },
      { content: [] },
      ({ puck, content, when, box, side, gap }) => {
        const meta = puck?.metadata as SectionMetadata | undefined
        const editing = isEditing(puck)
        const Content = asSlot(content)
        const on = (when || undefined) as EmptyWhen | undefined
        // Null: a page with neither a listing nor a cart.
        const shows = emptyShows(on, meta?.browseView, meta?.cartView)
        const note = bc.hints[on ?? 'empty']
        // Over the editor's sample cart both are drawn, so the empty state can still be designed.
        const sample = editing && meta?.cartView?.sample === true
        if (shows === false && !sample) return editing ? <BlocksCardHint text={note} /> : null
        if (shows === null && !editing) return null
        const framed = box === 'solid' || box === 'none'
        const left = side === 'left'
        // A listing goes across the whole width; words sit in the middle or at the left.
        const items =
          on === 'results'
            ? 'items-stretch'
            : left
              ? 'items-start'
              : framed
                ? 'items-center text-center'
                : 'items-center'
        return (
          <div
            className={
              framed || left
                ? `w-full ${EMPTY_BOX[box as 'solid'] ?? EMPTY_BOX.dashed}`
                : EMPTY.root
            }
            data-slot="empty-state"
          >
            {sample ? <BlocksCardHint text={note} /> : null}
            <Content
              className={`flex flex-col ${items} ${typeof gap === 'number' ? 'gap-(--empty-gap)' : 'gap-3'}`}
              {...(typeof gap === 'number'
                ? { style: { '--empty-gap': `${gap / 16}rem` } as CSSProperties }
                : {})}
              minEmptyHeight={64}
            />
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
