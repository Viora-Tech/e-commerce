import 'server-only'
import {
  type BlocksBrowseView,
  type BrowseFilterGroup,
  type CardProduct,
  formatPaise,
} from '@commerce/blocks'
import type { BrowseFacets, BrowseResult } from '@commerce/core'
import {
  activeFilters,
  type BrowseFilters,
  type BrowseSort,
  browseHref,
  EMPTY_FILTERS,
  FILTER_PARAM,
  pickedValues,
} from '@commerce/core/browse'
import { resolveFilterGroups, tagValueLabel } from '@commerce/core/filter-config'
import { browseContent as copy, SORT_LABELS } from '@/data/browse'

type ViewInput = {
  kind: BlocksBrowseView['kind']
  path: string
  q?: string | undefined
  title: string
  description?: unknown
  imageUrl?: string | null | undefined
  imageVariants?: BlocksBrowseView['imageVariants']
  products: CardProduct[]
  /** Null: a search page with no words yet (nothing listed). */
  result: BrowseResult | null
  filters: BrowseFilters
  sort: BrowseSort
  defaultSort: BrowseSort
  sorts: BrowseSort[]
  page: number
  perPage: number
}

const GROUP_TITLE: Record<string, string> = {
  availability: copy.availability,
  giftCard: copy.kind,
  price: copy.price,
  productType: copy.productType,
  vendor: copy.vendor,
  tags: copy.tag,
}

/** A filter value as a shopper reads it (`1` / `0` codes named). */
function valueLabel(source: string, type: string, value: string): string | undefined {
  if (source === 'availability') return value === '1' ? copy.inStock : copy.outOfStock
  if (source === 'giftCard') return value === '1' ? copy.kindGiftCards : copy.kindProducts
  if (type === 'boolean') return value === '1' ? copy.yes : copy.no
  return undefined
}

/** A picked filter's chip, as the older listing words it. */
function chipLabel(kind: string, value: string, f: BrowseFilters, facets: BrowseFacets): string {
  if (kind === 'available') return copy.chip.available(value)
  if (kind === 'giftCard') return copy.chip.giftCard(value)
  if (kind.startsWith('tagGroup:')) return tagValueLabel(value)
  const field = facets.metafields.find((m) => kind === `metafield:${m.key}`)
  if (field?.type === 'boolean') return `${field.name}: ${value === '1' ? copy.yes : copy.no}`
  if (kind === 'price')
    return copy.chip.price(
      f.priceMin === null ? null : formatPaise(f.priceMin),
      f.priceMax === null ? null : formatPaise(f.priceMax),
    )
  return value
}

/**
 * A collection or search listing as plain data for the Blocks theme's collection and search
 * blocks (`SectionMetadata.browseView`), from the same loaders and filter settings the older
 * listing (`BrowseResults`) uses. Pure apart from the copy.
 */
export function blocksBrowseView(input: ViewInput): BlocksBrowseView {
  const { result, filters, path, q } = input
  const sortParam = input.sort === input.defaultSort ? null : input.sort
  const href = (f: BrowseFilters, page = 1) =>
    browseHref(path, { q, filters: f, sort: sortParam, page })
  const groups: BrowseFilterGroup[] = (
    result ? resolveFilterGroups(result.facets, result.filterConfig, 'theme') : []
  ).map((g) => {
    const picked = pickedValues(filters, g.slot)
    const price = g.type === 'price_range'
    return {
      id: g.id,
      title: g.label ?? GROUP_TITLE[g.source] ?? g.id,
      param: g.param,
      type: g.type,
      values: g.values.map((v) => ({
        value: v.value,
        label: v.label ?? valueLabel(g.source, g.type, v.value) ?? v.value,
        count: v.count,
        checked: picked.includes(v.value),
      })),
      ...(price
        ? {
            price: {
              max: Math.ceil((g.priceMax ?? 0) / 100),
              min: filters.priceMin === null ? null : filters.priceMin / 100,
              to: filters.priceMax === null ? null : filters.priceMax / 100,
              minParam: FILTER_PARAM.priceMin,
              maxParam: FILTER_PARAM.priceMax,
            },
          }
        : {}),
      open:
        g.source === 'availability' ||
        (price ? filters.priceMin !== null || filters.priceMax !== null : picked.length > 0),
    }
  })
  return {
    kind: input.kind,
    path,
    q,
    title: input.title,
    description: input.description ?? null,
    imageUrl: input.imageUrl ?? null,
    imageVariants: input.imageVariants ?? null,
    corrected: result?.corrected ?? null,
    products: input.products,
    total: result?.total ?? 0,
    page: input.page,
    pages: Math.max(1, Math.ceil((result?.total ?? 0) / input.perPage)),
    sort: input.sort,
    sortParam,
    sorts: input.sorts.map((s) => ({ value: s, label: SORT_LABELS[s] })),
    groups,
    active: (result ? activeFilters(filters) : []).map((c) => ({
      label: result ? chipLabel(c.kind, c.value, filters, result.facets) : c.value,
      href: href(c.without),
    })),
    clearHref: href(EMPTY_FILTERS),
    // A page number no listing has, swapped for `{page}` by the Pagination block.
    pageHref: href(filters, 987654321).replace('987654321', '{page}'),
  }
}
