'use client'

import type { CatalogSummary, DomainView, MarketView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Earth, ListTree, ListView } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import type { StoreDefaults } from '@/components/markets/store-defaults'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter, useSearchParams } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { marketOverrides } from './market-overrides'
import MarketRowActions from './market-row-actions'
import MarketSuggestionCard from './market-suggestion-card'
import MarketsGraph from './markets-graph'
import MarketsTable from './markets-table'
import MarketsToolbar, { type MarketSort, type MarketStatus } from './markets-toolbar'
import MarketsTopBar from './markets-top-bar'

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
  /** Countries shoppers came from that no market sells to yet: Shopify's suggested rows. */
  suggested?: string[] | undefined
}

/** Shopify's two market statuses: our switch on is Active, off is Draft. */
function statusOf(m: MarketView): MarketStatus {
  return m.enabled ? 'active' : 'draft'
}

/** The markets in the chosen order, by name, created (ids are time-ordered) or status, A–Z or Z–A. */
function sorted(markets: MarketView[], sort: MarketSort): MarketView[] {
  const key = (m: MarketView) =>
    sort.startsWith('name') ? m.name.toLowerCase() : sort.startsWith('created') ? m.id : statusOf(m)
  const dir = sort.endsWith('asc') ? 1 : -1
  return [...markets].sort((a, b) => key(a).localeCompare(key(b)) * dir)
}

/**
 * Markets, as Shopify's list (owner's screenshot, 1 Dec 2026): a small "Markets" title with
 * Graph view and Create market; one card with a full-width search, filter and sort icons, a grey
 * header row, plain rows (name, solid status badge, flags, customizations) and the suggested
 * "Create United States Market" rows. The visitor-suggestion setting sits behind the gear.
 */
export default function MarketsList({
  markets,
  domains,
  catalogs,
  defaults,
  suggestMarket,
  unshipped = {},
  suggested = [],
}: MarketsListProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const searchParams = useSearchParams()
  const [query, setQuery] = useState('')
  const [statuses, setStatuses] = useState<MarketStatus[]>([])
  const [sort, setSort] = useState<MarketSort>('name-asc')
  const [deleting, setDeleting] = useState<MarketView | null>(null)
  const [switching, setSwitching] = useState<string | null>(null)
  // A status flips at once and stays flipped while the page reloads its markets.
  const [enabledNow, setEnabledNow] = useState<Record<string, boolean>>({})

  // Helpers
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
  const handleSortName = () => setSort((s) => (s === 'name-asc' ? 'name-desc' : 'name-asc'))

  // Render logic
  // Shopify's graph is its own page (Markets / Markets graph view): here `?view=graph`.
  const graph = searchParams.get('view') === 'graph'
  const l = copy.list
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const shown = markets.map((m) => ({ ...m, enabled: enabledNow[m.id] ?? m.enabled }))
  const needle = query.trim().toLowerCase()
  const matching = sorted(
    shown.filter(
      (m) =>
        (statuses.length === 0 || statuses.includes(statusOf(m))) &&
        (!needle ||
          m.name.toLowerCase().includes(needle) ||
          m.countries.some((c) => c.toLowerCase() === needle)),
    ),
    sort,
  )
  // Suggestions only on the plain list, for members who can create a market.
  const suggestions = canManage && !needle && statuses.length === 0 ? suggested : []

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.title, href: routes.markets.list(), icon: Earth }}
        back={graph ? routes.markets.list() : undefined}
        current={graph ? copy.graph.title : undefined}
        actions={
          <>
            {graph ? null : (
              <MarketSuggestionCard suggestMarket={suggestMarket} canManage={canManage} />
            )}
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={graph ? routes.markets.list() : routes.markets.graph()} />}
            >
              {graph ? <ListView aria-hidden="true" /> : <ListTree aria-hidden="true" />}
              {graph ? l.listView : l.graphView}
            </Button>
            {canManage ? (
              <Button render={<Link href={routes.markets.new()} />} nativeButton={false}>
                {l.create}
              </Button>
            ) : null}
          </>
        }
      />
      {graph ? (
        <MarketsGraph markets={shown} domains={domains} defaults={defaults} />
      ) : (
        <Card className="gap-0 overflow-hidden rounded-lg p-0">
          <MarketsToolbar
            query={query}
            onQueryChange={setQuery}
            statuses={statuses}
            onStatusesChange={setStatuses}
            sort={sort}
            onSortChange={setSort}
          />
          <MarketsTable
            markets={matching}
            customizations={customizations}
            unshipped={unshipped}
            suggested={suggestions}
            onSortName={handleSortName}
            empty={<EmptyState heading={l.noResults.heading} body={l.noResults.body} />}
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
        </Card>
      )}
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
