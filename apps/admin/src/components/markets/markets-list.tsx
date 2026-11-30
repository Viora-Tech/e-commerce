'use client'

import type { CatalogSummary, DomainView, MarketView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Earth, ListTree, ListView } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import type { StoreDefaults } from '@/app/(admin)/markets/load'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import type { FilterGroup } from '@/components/table/filter-panel/types'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import MarketIncludes from './market-includes'
import MarketNameCell from './market-name-cell'
import { marketOverrides } from './market-overrides'
import MarketRowActions from './market-row-actions'
import MarketSuggestionCard from './market-suggestion-card'
import MarketsGraph from './markets-graph'

type MarketsListProps = {
  /** Every market, the primary one (India) first. */
  markets: MarketView[]
  domains: DomainView[]
  /** For the Graph view and the Customizations column: catalog names. */
  catalogs: CatalogSummary[]
  /** What every market starts from (the Graph view's Store defaults card). */
  defaults: StoreDefaults
  /** Settings for every market: whether the online store suggests the visitor's market. */
  suggestMarket: boolean
  /** Countries without shipping (no zone with a rate), by market id; missing counts as none. */
  unshipped?: Record<string, number> | undefined
}

type Status = 'active' | 'draft'

/** Markets are few: one page holds them all. */
const PER_PAGE = 100

/** Shopify's two market statuses: our switch on is Active, off is Draft. */
function statusOf(m: MarketView): Status {
  return m.enabled ? 'active' : 'draft'
}

/**
 * Markets, as Shopify's list: Graph view and Create market up top; a table with search, a
 * Status filter (Active, Draft) and a sort by name or status; columns Market, Status, Includes
 * (flags and names) and Customizations. Our Primary and "without shipping" chips, row kebab and
 * the visitor-suggestion card stay.
 */
export default function MarketsList({
  markets,
  domains,
  catalogs,
  defaults,
  suggestMarket,
  unshipped = {},
}: MarketsListProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [graph, setGraph] = useState(false)
  const [query, setQuery] = useState('')
  const [statuses, setStatuses] = useState<string[]>([])
  const [deleting, setDeleting] = useState<MarketView | null>(null)
  const [switching, setSwitching] = useState<string | null>(null)
  // A status flips at once and stays flipped while the page reloads its markets.
  const [enabledNow, setEnabledNow] = useState<Record<string, boolean>>({})

  // Helpers
  const statusLabel = (s: Status) => (s === 'active' ? copy.list.active : copy.list.draft)
  // What each market changes from the store (Shopify's Customizations).
  const customizations = (m: MarketView) =>
    m.isPrimary
      ? ''
      : marketOverrides(
          m,
          markets.find((p) => p.isPrimary),
          {
            primaryHost: domains.find((d) => d.isPrimary)?.hostname ?? '',
            catalogName: (id) => catalogs.find((c) => c.id === id)?.name ?? null,
            languageName: (code) => copy.languages[code] ?? code,
          },
        )
          .map((o) => o.value)
          .join(' · ')

  // Event handlers
  const handleToggle = async (market: MarketView, enabled: boolean) => {
    setSwitching(market.id)
    setEnabledNow((now) => ({ ...now, [market.id]: enabled }))
    try {
      await api.markets.setEnabled({ id: market.id, enabled })
      toast.success(enabled ? copy.toasts.on(market.name) : copy.toasts.off(market.name))
      router.refresh()
    } catch (err) {
      setEnabledNow((now) => ({ ...now, [market.id]: market.enabled }))
      toast.error(errorText(err, copy.toasts.failed))
    } finally {
      setSwitching(null)
    }
  }
  const handleDelete = async () => {
    if (!deleting) return
    try {
      const { outcome } = await api.markets.delete({ id: deleting.id })
      toast.success(outcome === 'deleted' ? copy.toasts.deleted : copy.toasts.disabled)
      // A market with orders is set to draft instead: show what the server now holds.
      setEnabledNow(({ [deleting.id]: _gone, ...rest }) => rest)
      setDeleting(null)
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.toasts.failed))
      throw err
    }
  }

  // Render logic
  const l = copy.list
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const primaryHost = domains.find((d) => d.isPrimary)?.hostname ?? ''
  const onlyPrimary = markets.every((m) => m.isPrimary)
  const shown = markets.map((m) => ({ ...m, enabled: enabledNow[m.id] ?? m.enabled }))
  const needle = query.trim().toLowerCase()
  const matching = shown.filter(
    (m) =>
      (statuses.length === 0 || statuses.includes(statusOf(m))) &&
      (!needle ||
        m.name.toLowerCase().includes(needle) ||
        m.countries.some((c) => c.toLowerCase() === needle)),
  )
  const groups: FilterGroup[] = [
    {
      key: 'status',
      label: l.sortStatus,
      type: 'checks',
      options: [
        { value: 'active', label: l.active },
        { value: 'draft', label: l.draft },
      ],
      value: statuses,
      onChange: setStatuses,
    },
  ]
  const columns: ResourceColumnSpec<MarketView>[] = [
    {
      id: 'market',
      title: copy.columns.market,
      sortTitle: l.sortName,
      sortValue: (m) => m.name.toLowerCase(),
      sortLabels: { asc: l.az, desc: l.za, first: 'asc' },
      hideable: false,
      align: 'start',
      className: 'w-72',
      render: (m) => (
        <MarketNameCell market={m} primaryHost={primaryHost} unshipped={unshipped[m.id] ?? 0} />
      ),
    },
    {
      id: 'status',
      title: copy.columns.status,
      sortTitle: l.sortStatus,
      sortValue: (m) => statusLabel(statusOf(m)),
      sortLabels: { asc: l.az, desc: l.za, first: 'asc' },
      align: 'start',
      render: (m) => (
        <StatusChip tone={m.enabled ? 'success' : 'neutral'}>{statusLabel(statusOf(m))}</StatusChip>
      ),
    },
    {
      id: 'includes',
      title: copy.columns.includes,
      align: 'start',
      className: 'w-80',
      render: (m) => <MarketIncludes countries={m.countries} />,
    },
    {
      id: 'customizations',
      title: copy.columns.customizations,
      align: 'start',
      render: (m) => <span className="text-muted-foreground">{customizations(m)}</span>,
    },
  ]
  const headerActions = (
    <>
      <Button variant="outline" onClick={() => setGraph((g) => !g)}>
        {graph ? <ListView aria-hidden="true" /> : <ListTree aria-hidden="true" />}
        {graph ? l.listView : l.graphView}
      </Button>
      {canManage ? (
        <Button render={<Link href={routes.markets.new()} />} nativeButton={false}>
          {l.create}
        </Button>
      ) : null}
    </>
  )

  return (
    <PageBody>
      <PageHeader title={copy.title} summary={copy.intro} actions={headerActions} />
      {graph ? (
        <MarketsGraph markets={shown} domains={domains} catalogs={catalogs} defaults={defaults} />
      ) : (
        <ResourceTable
          resourceName={l.resource}
          columns={columns}
          items={matching}
          getId={(m) => m.id}
          href={(m) => routes.markets.detail(m.id)}
          selectable={false}
          query={query}
          onQueryChange={setQuery}
          filterGroups={groups}
          onClearAll={() => {
            setQuery('')
            setStatuses([])
          }}
          page={1}
          perPage={PER_PAGE}
          total={matching.length}
          onPageChange={() => undefined}
          noResults={l.noResults}
          rowActions={
            canManage
              ? (m) => (
                  <MarketRowActions
                    market={m}
                    switching={switching === m.id}
                    onEdit={() => router.push(routes.markets.detail(m.id))}
                    onDelete={() => setDeleting(m)}
                    onToggle={(enabled) => handleToggle(m, enabled)}
                  />
                )
              : undefined
          }
        />
      )}
      {onlyPrimary && !graph ? (
        <DataCard>
          <EmptyState
            icon={Earth}
            heading={copy.empty.heading}
            body={copy.empty.body}
            action={
              canManage ? (
                <Button
                  variant="outline"
                  render={<Link href={routes.markets.new()} />}
                  nativeButton={false}
                >
                  {l.create}
                </Button>
              ) : undefined
            }
          />
        </DataCard>
      ) : null}
      <MarketSuggestionCard suggestMarket={suggestMarket} canManage={canManage} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={copy.confirmDelete.title(deleting?.name ?? '')}
        body={copy.confirmDelete.body}
        confirmLabel={copy.confirmDelete.confirm}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </PageBody>
  )
}
