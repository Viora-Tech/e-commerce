import { FILTERS_WIDE } from '../components/blocks-theme/blocks-browse-styles'
import BlocksPredictiveSearch from '../components/blocks-theme/blocks-predictive-search'
import BlocksSearchBox from '../components/blocks-theme/blocks-search-box'
import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksBrowseContent as bc } from '../data/blocks-theme-browse'
import {
  block,
  C,
  isEditing,
  leafDefaults,
  leafLayout,
  type PuckProp,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
} from './blocks-theme-fields'
import { type Configs, nodeOf } from './blocks-theme-page'
import type { SectionMetadata } from './dynamic'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme search page, Search box, Predictive search
 * WHAT:  The Blocks theme's search results page ("Search page"): a heading and the Search box,
 *        then the collection page's listing blocks (count, sort, filters, results grid, empty
 *        state, paging) on the route's search listing (`metadata.browseView`, kind `search`).
 *        Predictive search is a header block: a field that lists products while the shopper
 *        types, from the storefront's own `/api/search/suggest`.
 * WHERE: `./blocks-theme.tsx` merges these in; the listing blocks are `./blocks-theme-browse.tsx`.
 */

const viewOf = (puck: PuckProp | undefined) =>
  (puck?.metadata as SectionMetadata | undefined)?.browseView

function searchLeaves(): Configs {
  return {
    BlocksSearchBox: block(
      'BlocksSearchBox',
      {
        fields: {
          placeholder: C({ type: 'text', label: bc.fields.placeholder }),
          button: C({ type: 'text', label: bc.fields.buttonText }),
          // Added later with no default: a box saved before it draws the same.
          look: C({
            ...segments(bc.fields.look, [
              ['plain', bc.fields.plain],
              ['field', bc.fields.fieldLook],
            ]),
            unset: 'plain',
          }),
          ...leafLayout(false),
        },
      },
      {
        placeholder: bc.ui.searchPlaceholder,
        button: bc.ui.search,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({ puck, placeholder, button, look }) => (
        <BlocksSearchBox
          q={viewOf(puck)?.q ?? ''}
          placeholder={placeholder as string}
          button={button as string}
          look={look === 'field' ? 'field' : 'plain'}
        />
      ),
    ),
    BlocksPredictiveSearch: block(
      'BlocksPredictiveSearch',
      {
        fields: {
          placeholder: C({ type: 'text', label: bc.fields.placeholder }),
          limit: C({ type: 'number', label: bc.fields.limit, min: 1, max: 6 }),
          ...leafLayout(false),
        },
      },
      { placeholder: bc.ui.searchPlaceholder, limit: 5, ...leafDefaults(false) },
      ({ puck, placeholder, limit }) => (
        <BlocksPredictiveSearch
          placeholder={placeholder as string}
          limit={limit as number}
          editing={isEditing(puck)}
        />
      ),
    ),
  }
}

/** The search blocks and the Search page section (over the listing blocks in `leaves`). */
export function blocksSearchSections(leaves: Configs): Configs {
  const own = searchLeaves()
  const node = nodeOf({ ...leaves, ...own })
  return {
    ...own,
    BlocksMainSearch: block(
      'BlocksMainSearch',
      { ...sectionGroupShape({ animation: false }), padding: false },
      {
        ...SECTION_GROUP_DEFAULTS,
        gap: 32,
        paddingTop: 40,
        paddingBottom: 64,
        content: [
          node('BlocksGroup', {
            _name: 'Search',
            width: 'fill',
            mobileWidth: 'fill',
            maxWidth: 640,
            gap: 16,
            content: [
              node('BlocksHeading', { text: bc.defaults.searchHeading, size: 'h1' }),
              node('BlocksSearchBox'),
            ],
          }),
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
            _name: 'Listing',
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
                  node('BlocksEmptyState', {
                    content: [
                      node('BlocksHeading', {
                        text: bc.defaults.searchEmptyHeading,
                        size: 'h3',
                        alignment: 'center',
                      }),
                      node('BlocksText', {
                        body: bc.defaults.searchEmptyText,
                        alignment: 'center',
                      }),
                      node('BlocksButton', {
                        label: bc.defaults.emptyButton,
                        href: '/collections/all',
                      }),
                    ],
                  }),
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
            slot="blocks-main-search"
            className={FILTERS_WIDE}
          />
        )
      },
      {},
      true,
    ),
  }
}
