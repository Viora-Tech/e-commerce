import type { CatalogSummary } from '@commerce/core'
import { Clock, Globe } from '@commerce/ui/icons'
import MarketBadge from '@/components/markets/market-badge'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { catalogsContent } from '@/data/catalogs'
import { percentLabel } from './catalog-form-state'

const quiet = (text: string) => <span className="text-muted-foreground-soft">{text}</span>

/**
 * The catalog list's columns, as Shopify's Catalogs index: Title, Status, Assigned to (the
 * markets selling from it), Rollouts (an icon while an unended rollout will change it), Price
 * overrides (its fixed prices), Overall adjustment and Products.
 */
export const catalogColumns = (
  copy: typeof catalogsContent,
  rolloutCatalogIds: ReadonlySet<string>,
): ResourceColumnSpec<CatalogSummary>[] => [
  {
    id: 'name',
    title: copy.columns.name,
    sortValue: (c) => c.name.toLowerCase(),
    hideable: false,
    align: 'start',
    className: 'w-64',
    render: (c) => <span className="truncate font-medium text-ink-strong">{c.name}</span>,
  },
  {
    id: 'status',
    title: copy.columns.status,
    sortValue: (c) => c.status,
    render: (c) => (
      <MarketBadge tone={c.status === 'active' ? 'success' : 'neutral'}>
        {copy.statuses[c.status]}
      </MarketBadge>
    ),
  },
  {
    id: 'markets',
    title: copy.columns.markets,
    sortValue: (c) => c.markets.map((m) => m.name).join(', '),
    minWidth: 12,
    render: (c) =>
      c.markets.length > 0 ? (
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <Globe className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{c.markets.map((m) => m.name).join(', ')}</span>
        </span>
      ) : (
        quiet(copy.noMarkets)
      ),
  },
  {
    id: 'rollouts',
    title: copy.columns.rollouts,
    render: (c) =>
      rolloutCatalogIds.has(c.id) ? (
        <span title={copy.list.rolloutScheduled} className="inline-flex text-muted-foreground">
          <Clock className="size-4" aria-hidden="true" />
          <span className="sr-only">{copy.list.rolloutScheduled}</span>
        </span>
      ) : null,
  },
  {
    id: 'overrides',
    title: copy.columns.overrides,
    sortValue: (c) => c.fixedPriceCount,
    render: (c) =>
      c.fixedPriceCount > 0 ? <span className="tabular-nums">{c.fixedPriceCount}</span> : null,
  },
  {
    id: 'adjustment',
    title: copy.columns.adjustment,
    sortValue: (c) => c.priceAdjustmentBp,
    render: (c) =>
      c.priceAdjustmentBp === 0 ? (
        quiet(copy.noAdjustment)
      ) : (
        <span className="tabular-nums">{percentLabel(c.priceAdjustmentBp)}</span>
      ),
  },
  {
    id: 'products',
    title: copy.columns.products,
    sortValue: (c) => c.productCount,
    align: 'end',
    render: (c) => <span className="tabular-nums">{c.productCount}</span>,
  },
]
