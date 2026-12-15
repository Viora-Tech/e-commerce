'use client'

import type { CatalogView } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { Fragment, useEffect, useState } from 'react'
import { toast } from 'sonner'
import SearchField from '@/components/fields/search-field'
import EmptyState from '@/components/layout/empty-state'
import PillTabs from '@/components/layout/pill-tabs'
import InlineState from '@/components/states/inline-state'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import {
  type FixedPriceDraft,
  type PriceField,
  withoutBlank,
  withTyped,
} from './catalog-form-state'
import CatalogPriceRows from './catalog-price-rows'
import CatalogProductFilters, { type CatalogProductFilter } from './catalog-product-filters'
import CatalogProductSortMenu, { type CatalogProductSort } from './catalog-product-sort'

type Page = Awaited<ReturnType<typeof api.catalogs.productPrices>>

type CatalogPriceTableCardProps = {
  catalogId: string
  /** The adjustment typed on the pricing card, in basis points (null while not a number). */
  adjustmentBp: number | null
  includeCompareAt: boolean
  /** The market currencies fixed prices are typed in; none when prices stay the store's own. */
  currencies: string[]
  prices: FixedPriceDraft[]
  disabled: boolean
  /** The products card has unsaved changes: include / exclude waits for Save or Discard. */
  membershipLocked: boolean
  onPrices: (prices: FixedPriceDraft[]) => void
  /** After include / exclude: the catalog as saved, so the form takes its products. */
  onCatalog: (catalog: CatalogView) => void
}

const PER_PAGE = 20
const SEARCH_DELAY_MS = 250

type Tab = 'included' | 'excluded' | 'all'

/**
 * Markets › Catalog › Products, as Shopify's table: Included / Excluded / All, search, a row per
 * product (its variants open under it) with the store price and the catalog's price and
 * compare-at price, ticked rows included in or excluded from the catalog. Export and Import sit on
 * the Products heading.
 */
export default function CatalogPriceTableCard({
  catalogId,
  adjustmentBp,
  includeCompareAt,
  currencies,
  prices,
  disabled,
  membershipLocked,
  onPrices,
  onCatalog,
}: CatalogPriceTableCardProps) {
  // Hooks
  const { priceTable: copy } = useCopy(catalogsContent)
  const [tab, setTab] = useState<Tab>('included')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<CatalogProductFilter>({})
  const [sort, setSort] = useState<CatalogProductSort>('title-asc')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<string[]>([])
  const [expanded, setExpanded] = useState<string[]>([])
  const [moving, setMoving] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [query])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` (Try again, a move) re-runs the read
  useEffect(() => {
    let cancelled = false
    setFailed(false)
    api.catalogs
      .productPrices({
        id: catalogId,
        tab,
        search: search || undefined,
        ...filter,
        sort,
        page,
        perPage: PER_PAGE,
      })
      .then((next) => !cancelled && setData(next))
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [catalogId, tab, search, filter, sort, page, attempt])

  // Event handlers
  const handleTab = (next: Tab) => {
    setTab(next)
    setPage(1)
    setSelected([])
  }

  const handleFilter = (next: CatalogProductFilter) => {
    setFilter(next)
    setPage(1)
    setSelected([])
  }

  const handleQuery = (next: string) => {
    setQuery(next)
    setPage(1)
    setSelected([])
  }

  const handlePrice = (
    variantId: string,
    label: string,
    currency: string,
    field: PriceField,
    value: string,
  ) => {
    const next = withTyped(prices, { id: variantId, title: label }, currency, field, value)
    onPrices(withoutBlank(next, variantId, currency))
  }

  const handleMove = async (included: boolean) => {
    setMoving(true)
    try {
      const fresh = await api.catalogs.setProducts({
        id: catalogId,
        productIds: selected,
        included,
      })
      onCatalog(fresh)
      toast.success(
        included ? copy.includedToast(selected.length) : copy.excludedToast(selected.length),
      )
      setSelected([])
      setAttempt((n) => n + 1)
    } catch (err) {
      toast.error(errorText(err, copy.moveFailed))
    } finally {
      setMoving(false)
    }
  }

  // Render logic
  const rows = data?.rows ?? []
  const total = data?.total ?? 0
  const from = total === 0 ? 0 : (page - 1) * PER_PAGE + 1
  const to = Math.min(total, page * PER_PAGE)
  const ids = rows.map((r) => r.productId)
  const allTicked = ids.length > 0 && ids.every((id) => selected.includes(id))
  const ticked = rows.filter((r) => selected.includes(r.productId))
  const canExclude = ticked.some((r) => r.included)
  const canInclude = ticked.some((r) => !r.included)
  const selectDisabled = disabled || membershipLocked || moving
  /** A price and a compare-at column per currency; one pair, in rupees, without any. */
  const pairs = Math.max(1, currencies.length)

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs">
      {membershipLocked ? (
        <p className="border-b px-3 py-2 text-caption text-muted-foreground">{copy.saveFirst}</p>
      ) : null}
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
          <PillTabs
            variant="segmented"
            value={tab}
            onChange={handleTab}
            tabs={[
              { value: 'included' as Tab, label: copy.included },
              { value: 'excluded' as Tab, label: copy.excluded },
              { value: 'all' as Tab, label: copy.all },
            ]}
          />
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <SearchField
              className="w-full sm:w-56"
              value={query}
              onChange={(e) => handleQuery(e.target.value)}
              placeholder={copy.search}
              aria-label={copy.search}
              autoComplete="off"
            />
            <CatalogProductSortMenu sort={sort} onSortChange={setSort} />
          </div>
        </div>
        <CatalogProductFilters
          facets={data?.facets ?? null}
          filter={filter}
          onFilterChange={handleFilter}
        />
        {failed ? (
          <InlineState
            kind="error"
            heading={copy.failed}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : data === null ? (
          <div className="flex flex-col gap-2 p-3" role="status" aria-label={copy.loading}>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-4/5" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            variant="inline"
            body={
              tab === 'included'
                ? copy.emptyIncluded
                : tab === 'excluded'
                  ? copy.emptyExcluded
                  : copy.emptyAll
            }
            className="my-4"
          />
        ) : (
          <div className="overflow-x-auto border-t border-border">
            <table className="w-full text-body" style={{ minWidth: `${22 + pairs * 18}rem` }}>
              <thead className="border-b border-border bg-muted/60 text-caption text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2 text-left font-medium">
                    <Checkbox
                      aria-label={copy.selectAll}
                      checked={allTicked}
                      disabled={selectDisabled}
                      onCheckedChange={(on) => setSelected(on === true ? ids : [])}
                    />
                  </th>
                  {selected.length > 0 ? (
                    <th colSpan={2 + pairs * 2} className="px-3 py-2 text-left font-medium">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-ink-strong">{copy.selected(selected.length)}</span>
                        <span className="flex gap-2">
                          {canInclude ? (
                            <Button
                              size="sm"
                              variant="outline"
                              loading={moving}
                              onClick={() => handleMove(true)}
                            >
                              {copy.include}
                            </Button>
                          ) : null}
                          {canExclude ? (
                            <Button
                              size="sm"
                              variant="outline"
                              loading={moving}
                              onClick={() => handleMove(false)}
                            >
                              {copy.exclude}
                            </Button>
                          ) : null}
                        </span>
                      </span>
                    </th>
                  ) : (
                    <>
                      <th className="px-3 py-2 text-left font-medium">{copy.product}</th>
                      <th className="w-32 px-3 py-2 text-right font-medium">{copy.basePrice}</th>
                      {(currencies.length > 0 ? currencies : [null]).map((currency) => (
                        <Fragment key={currency ?? 'store'}>
                          <th className="w-36 px-3 py-2 text-right font-medium">
                            {currency ? copy.priceIn(currency) : copy.catalogPrice}
                          </th>
                          <th className="w-36 px-3 py-2 text-right font-medium">
                            {currency && pairs > 1 ? copy.compareAtIn(currency) : copy.compareAt}
                          </th>
                        </Fragment>
                      ))}
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <CatalogPriceRows
                    key={r.productId}
                    row={r}
                    showMembership={tab === 'all'}
                    selected={selected.includes(r.productId)}
                    expanded={expanded.includes(r.productId)}
                    editable={r.included && currencies.length > 0}
                    adjustmentBp={adjustmentBp}
                    includeCompareAt={includeCompareAt}
                    currencies={currencies}
                    prices={prices}
                    disabled={disabled}
                    selectDisabled={selectDisabled}
                    onSelect={(on) =>
                      setSelected((s) =>
                        on ? [...s, r.productId] : s.filter((id) => id !== r.productId),
                      )
                    }
                    onToggle={() =>
                      setExpanded((s) =>
                        s.includes(r.productId)
                          ? s.filter((id) => id !== r.productId)
                          : [...s, r.productId],
                      )
                    }
                    onPrice={handlePrice}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > PER_PAGE ? (
          <div className="flex items-center justify-end gap-2 border-t px-3 py-2 text-caption text-muted-foreground">
            <span className="tabular-nums">{copy.page(from, to, total)}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => setPage((n) => n - 1)}
            >
              {copy.previous}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={to >= total}
              onClick={() => setPage((n) => n + 1)}
            >
              {copy.next}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
