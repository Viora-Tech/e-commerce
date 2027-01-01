'use client'

import { siteConfig } from '@commerce/config/site'
import type { CatalogSummary } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { CircleCheck, CircleDashed, Layers, PackageOpen } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import DeleteRowMenu from '@/components/table/delete-row-menu'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { catalogColumns } from './catalog-columns'
import CatalogsBulkActions from './catalogs-bulk-actions'

type CatalogsListProps = {
  catalogs: CatalogSummary[]
  /** Catalogs an unended rollout (scheduled, running or paused) will change. */
  rolloutCatalogIds: string[]
}

type StatusView = CatalogSummary['status'] | null

const VIEWS: CatalogSummary['status'][] = ['active', 'draft']
const COLUMNS_KEY = 'catalogs-list-columns'

/**
 * Markets › Catalogs, laid out as Shopify's on the Orders table: the small "Catalogs" bar with
 * Create catalog; one card with the All / Active / Draft view menu, "Search and filter", the
 * columns menu, ticked rows with bulk actions and a row ⋯ menu. Every catalog is loaded, so the
 * search, views and pages work in the browser.
 */
export default function CatalogsList({ catalogs, rolloutCatalogIds }: CatalogsListProps) {
  // Hooks
  const copy = useCopy(catalogsContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [view, setView] = useState<StatusView>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState<number>(siteConfig.ui.rowsPerPage.default)

  // Helpers
  const countOf = (s: StatusView) =>
    s === null ? catalogs.length : catalogs.filter((c) => c.status === s).length

  // Event handlers
  const handleStatus = async (c: CatalogSummary, status: CatalogSummary['status']) => {
    try {
      await api.catalogs.update({ id: c.id, status })
      toast.success(copy.list.statusChanged(copy.statuses[status]))
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.list.statusFailed))
    }
  }

  // Render logic
  const needle = query.trim().toLowerCase()
  const shown = catalogs.filter(
    (c) =>
      (view === null || c.status === view) &&
      (needle === '' ||
        c.name.toLowerCase().includes(needle) ||
        c.markets.some((m) => m.name.toLowerCase().includes(needle))),
  )
  const visible = shown.slice((page - 1) * perPage, page * perPage)
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const createButton = canManage ? (
    <Button nativeButton={false} render={<Link href={routes.catalogs.new()} />}>
      {copy.create}
    </Button>
  ) : null

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.title, href: routes.catalogs.list(), icon: Layers }}
        actions={createButton}
      />
      {catalogs.length === 0 ? (
        <EmptyState
          variant="page"
          icon={PackageOpen}
          heading={copy.empty.heading}
          body={copy.empty.body}
          action={createButton}
        />
      ) : (
        <ResourceTable
          fill
          resourceName={copy.list.resource}
          columns={catalogColumns(copy, new Set(rolloutCatalogIds))}
          items={visible}
          getId={(c) => c.id}
          href={(c) => routes.catalogs.detail(c.id)}
          columnsStorageKey={COLUMNS_KEY}
          selectable={canManage}
          rowActions={
            canManage
              ? (c) => (
                  <DeleteRowMenu
                    menuLabel={copy.list.actionsFor(c.name)}
                    label={copy.list.delete}
                    confirm={{
                      title: copy.confirmDelete.title(c.name),
                      body: copy.confirmDelete.body,
                      confirm: copy.confirmDelete.confirm,
                      cancel: copy.list.cancel,
                    }}
                    deleted={copy.toasts.deleted}
                    failed={copy.list.deleteFailed}
                    onDelete={() => api.catalogs.delete({ id: c.id })}
                    onChanged={() => router.refresh()}
                    before={[
                      {
                        label: copy.list.setActive,
                        icon: CircleCheck,
                        hidden: c.status === 'active',
                        onSelect: () => handleStatus(c, 'active'),
                      },
                      {
                        label: copy.list.setDraft,
                        icon: CircleDashed,
                        hidden: c.status === 'draft',
                        onSelect: () => handleStatus(c, 'draft'),
                      },
                    ]}
                  />
                )
              : undefined
          }
          bulkActions={
            canManage
              ? (ids, clear) => (
                  <CatalogsBulkActions
                    ids={ids}
                    onDone={() => {
                      clear()
                      router.refresh()
                    }}
                  />
                )
              : undefined
          }
          query={query}
          onQueryChange={(q) => {
            setQuery(q)
            setPage(1)
          }}
          onClearAll={() => {
            setQuery('')
            setView(null)
            setPage(1)
          }}
          views={
            <ViewSelect<StatusView>
              label={copy.list.viewLabel}
              value={view}
              onChange={(v) => {
                setView(v)
                setPage(1)
              }}
              custom={
                needle
                  ? { label: view ? copy.tabs[view] : copy.list.customView, count: shown.length }
                  : undefined
              }
              options={[
                { value: null, label: copy.tabs.all, count: countOf(null) },
                ...VIEWS.map((s) => ({ value: s, label: copy.tabs[s], count: countOf(s) })),
              ]}
            />
          }
          page={page}
          perPage={perPage}
          total={shown.length}
          onPageChange={setPage}
          onPerPageChange={(n) => {
            setPerPage(n)
            setPage(1)
          }}
          empty={needle ? copy.list.noResults : copy.list.emptyView}
          noResults={copy.list.noResults}
        />
      )}
    </PageBody>
  )
}
