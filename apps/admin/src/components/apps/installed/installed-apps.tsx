'use client'

import { siteConfig } from '@commerce/config/site'
import { SquareTerminal, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import ResourceTable from '@/components/table/resource-table'
import RowMenu from '@/components/table/row-menu'
import ViewSelect from '@/components/table/view-select'
import { appsPagesContent } from '@/data/apps-pages'
import { installedAppsContent } from '@/data/installed-apps'
import { useSidebarPinState } from '@/hooks/use-app-pin'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import {
  APP_STATUSES,
  type AppStatus,
  connectHref,
  installedApps,
  namesSentence,
  openHref,
  settingsHref,
  statusCounts,
} from '@/lib/app-access'
import { appGuideUrl } from '@/lib/app-guide-url'
import type { AppSummary } from '@/lib/app-summary'
import { matchesQuery } from '@/lib/apps-gallery'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AppsAttentionBanner from './apps-attention-banner'
import { installedColumns } from './installed-columns'
import PermissionsDialog from './permissions-dialog'

type InstalledAppsProps = {
  /** `/apps?details=<id>` (the app frame's "Manage app"): open that app's details. */
  detailsId?: string | undefined
}

const DEFAULT_PER_PAGE = siteConfig.ui.rowsPerPage.default

/** The developer docs' first-app guide: Shopify's "Develop apps" beside the App Store button. */
const DEVELOP_URL = `${siteConfig.urls.docs}/developer-docs/building/first-app`

/**
 * Apps (Shopify's Settings › Apps and sales channels, owner 1 Dec 2026): the installed apps as
 * rows (icon, name, maker, last activity) with a "…" each, a yellow banner for apps that need
 * attention, and Develop apps and App Store at the top. Installing happens on `/apps/install`.
 */
export default function InstalledApps({ detailsId }: InstalledAppsProps) {
  // Hooks
  const copy = useCopy(installedAppsContent)
  const pages = useCopy(appsPagesContent)
  const pins = useSidebarPinState()
  const router = useRouter()
  const [apps, setApps] = useState<AppSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [storeName, setStoreName] = useState<string | null>(null)
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState<number>(DEFAULT_PER_PAGE)
  const [permissionsApp, setPermissionsApp] = useState<AppSummary | null>(null)
  const [uninstalling, setUninstalling] = useState<AppSummary | null>(null)
  const [disconnecting, setDisconnecting] = useState<AppSummary | null>(null)
  const [bulk, setBulk] = useState<{ ids: string[]; clear: () => void } | null>(null)
  const [detailsOpened, setDetailsOpened] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once per mount
  useEffect(() => {
    void load()
    api.store
      .current()
      .then((s) => setStoreName(s?.name ?? null))
      .catch(() => setStoreName(null))
  }, [])

  // Helpers
  // Only an app with its own pages has a sidebar row to pin.
  const pinnable = (a: AppSummary) => a.admin.pages.length > 0 && pins !== null
  const load = async () => {
    setFailed(false)
    try {
      const list = await api.apps.list()
      setApps(list)
      // "Manage app" from an app's top bar lands here with that app's details open.
      if (detailsId && !detailsOpened) {
        setDetailsOpened(true)
        setPermissionsApp(list.find((a) => a.id === detailsId && a.installed) ?? null)
      }
    } catch {
      setFailed(true)
    }
  }
  const byline = (app: AppSummary) =>
    app.kind === 'connection' && app.company
      ? copy.byCompany(app.company)
      : copy.builtBy(siteConfig.brand.name)
  // The sidebar's app links come from the server layout: refresh it so the app goes from Apps.
  const afterChange = async () => {
    await load()
    router.refresh()
  }

  // Event handlers
  const handleStatusChange = (next: AppStatus | null) => {
    setStatus(next)
    setPage(1)
  }

  const handleQueryChange = (next: string) => {
    setQuery(next)
    setPage(1)
  }

  const handlePerPageChange = (next: number) => {
    setPerPage(next)
    setPage(1)
  }

  const handleUninstall = async () => {
    const app = uninstalling
    if (!app) return
    try {
      await api.apps.uninstall({ id: app.id })
      setPermissionsApp(null)
      toast.success(copy.toast.uninstalled(app.name), { description: copy.toast.uninstalledBody })
      await afterChange()
    } catch (err) {
      toast.error(errorText(err, copy.toast.failed))
      throw err
    }
  }

  const handleBulkUninstall = async () => {
    if (!bulk) return
    try {
      const { removed } = await api.apps.uninstallMany({ ids: bulk.ids })
      bulk.clear()
      toast.success(copy.toast.uninstalledMany(removed), {
        description: copy.toast.uninstalledBody,
      })
      await afterChange()
    } catch (err) {
      toast.error(errorText(err, copy.toast.failed))
      throw err
    }
  }

  const handleDisconnect = async () => {
    const app = disconnecting
    if (!app) return
    try {
      await api.apps.disconnect({ id: app.id })
      toast.success(copy.toast.disconnected(app.name))
      await afterChange()
    } catch (err) {
      toast.error(errorText(err, copy.toast.failed))
      throw err
    }
  }

  const handleDetailsClosed = () => {
    setPermissionsApp(null)
    if (detailsId) router.replace(routes.apps.list())
  }

  const handleTogglePin = (app: AppSummary) => {
    const key = routes.apps.page(app.id)
    const pinned = pins?.pinned.has(key) ?? false
    pins?.toggle(key)
    toast.success(pinned ? pages.menu.unpinned(app.name) : pages.menu.pinned(app.name))
  }

  // Render logic
  // A failed read shows in the table under the header (Try again), like every list.
  const installed = failed ? [] : installedApps(apps ?? [])
  const counts = statusCounts(installed)
  const shown = installed.filter(
    (a) => (status === null || a.status === status) && matchesQuery(a, query),
  )
  const pageItems = shown.slice((page - 1) * perPage, page * perPage)
  const summary =
    installed.length === 0
      ? copy.summary.none
      : [
          copy.summary.installed(installed.length),
          ...(counts.needsSetup > 0 ? [copy.summary.needsSetup(counts.needsSetup)] : []),
          ...(counts.error > 0 ? [copy.summary.problem(counts.error)] : []),
        ].join(' · ')
  const byId = new Map(installed.map((a) => [a.id, a]))
  const bulkNames = (bulk?.ids ?? []).map((id) => byId.get(id)?.name ?? id)
  const browse = (
    <Button variant="outline" nativeButton={false} render={<Link href={routes.apps.store()} />}>
      {pages.list.appStore}
    </Button>
  )
  const attention = installed.filter((a) => a.status === 'needsSetup' || a.status === 'error')
  return (
    <ProoflyListPage
      title={copy.title}
      summary={
        failed ? undefined : apps === null ? (
          // The summary line's height while the apps load, so the header does not grow.
          <span className="flex h-5 items-center" aria-hidden="true">
            <Skeleton className="h-3.5 w-48" />
          </span>
        ) : (
          summary
        )
      }
      width="form"
      actions={
        <>
          <Button
            variant="outline"
            nativeButton={false}
            render={<a href={DEVELOP_URL} target="_blank" rel="noopener noreferrer" />}
          >
            <SquareTerminal aria-hidden="true" />
            {pages.list.developApps}
          </Button>
          <Button nativeButton={false} render={<Link href={routes.apps.store()} />}>
            {pages.list.appStore}
          </Button>
        </>
      }
      controls={<AppsAttentionBanner apps={attention} />}
    >
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={installedColumns(copy, byline)}
        items={pageItems}
        getId={(a) => a.id}
        href={(a) => openHref(a) ?? routes.apps.page(a.id)}
        loading={apps === null && !failed}
        error={
          failed
            ? {
                heading: copy.loadFailed.heading,
                body: copy.loadFailed.body,
                onRetry: () => void load(),
              }
            : undefined
        }
        query={query}
        onQueryChange={handleQueryChange}
        onClearAll={() => handleStatusChange(null)}
        views={
          <ViewSelect
            value={status}
            onChange={handleStatusChange}
            options={[
              { value: null, label: copy.tabs.all, count: installed.length },
              ...APP_STATUSES.map((s) => ({ value: s, label: copy.tabs[s], count: counts[s] })),
            ]}
          />
        }
        page={page}
        perPage={perPage}
        onPerPageChange={handlePerPageChange}
        total={shown.length}
        onPageChange={setPage}
        bulkActions={(ids, clear) => (
          <Button variant="destructive" size="sm" onClick={() => setBulk({ ids, clear })}>
            <Trash2 aria-hidden="true" />
            {copy.bulk.uninstall(ids.length)}
          </Button>
        )}
        rowActions={(a) => (
          <RowMenu
            items={[
              { label: pages.menu.open, href: openHref(a) ?? undefined, hidden: !openHref(a) },
              { label: pages.menu.details, onSelect: () => setPermissionsApp(a) },
              a.status === 'needsSetup'
                ? { label: copy.menu.connect, href: connectHref(a) ?? undefined }
                : {
                    label: copy.menu.settings,
                    href: settingsHref(a) ?? undefined,
                    hidden: !settingsHref(a),
                  },
              {
                label: pins?.pinned.has(routes.apps.page(a.id))
                  ? pages.menu.unpin
                  : pages.menu.pin,
                onSelect: () => handleTogglePin(a),
                hidden: !pinnable(a),
              },
              { label: pages.menu.support, href: appGuideUrl(a.id), newTab: true },
              {
                label: copy.menu.disconnect,
                onSelect: () => setDisconnecting(a),
                hidden: !a.canDisconnect,
              },
              { label: copy.menu.uninstall, destructive: true, onSelect: () => setUninstalling(a) },
            ]}
          />
        )}
        empty={
          status === null
            ? { heading: copy.empty.heading, body: copy.empty.body, action: browse }
            : { heading: copy.noResults.headingFiltered, body: copy.noResults.body, action: browse }
        }
        noResults={{
          heading: copy.noResults.heading(query),
          body: copy.noResults.body,
          action: browse,
        }}
      />

      <PermissionsDialog
        app={permissionsApp}
        storeName={storeName}
        byline={byline}
        onClose={handleDetailsClosed}
        onRemove={setUninstalling}
      />

      <ConfirmDialog
        tone="destructive"
        open={uninstalling !== null}
        onOpenChange={(open) => !open && setUninstalling(null)}
        title={copy.confirmUninstall.title(uninstalling?.name ?? '')}
        body={copy.confirmUninstall.body}
        confirmLabel={copy.confirmUninstall.confirm}
        cancelLabel={copy.confirmUninstall.keep}
        onConfirm={handleUninstall}
      />
      <ConfirmDialog
        tone="destructive"
        open={bulk !== null}
        onOpenChange={(open) => !open && setBulk(null)}
        title={copy.confirmBulk.title(bulkNames.length)}
        body={copy.confirmBulk.body(namesSentence(bulkNames, copy))}
        confirmLabel={copy.bulk.uninstall(bulkNames.length)}
        cancelLabel={copy.confirmUninstall.keep}
        onConfirm={handleBulkUninstall}
      />
      <ConfirmDialog
        tone="destructive"
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title={copy.confirmDisconnect.title(disconnecting?.name ?? '')}
        body={copy.confirmDisconnect.body}
        confirmLabel={copy.confirmDisconnect.confirm}
        cancelLabel={copy.confirmUninstall.keep}
        onConfirm={handleDisconnect}
      />

    </ProoflyListPage>
  )
}
