import { catalogueApp } from '@commerce/core/app-catalogue'
import type { ComponentProps } from 'react'
import type { ResolvedAppPage } from '@/apps/resolve-app-page'
import AppFrameBar from '@/components/apps/app-frame-bar'
import AppListing from '@/components/apps/app-listing'
import AppShell from '@/components/apps/app-shell'
import PageBody from '@/components/layout/page-body'
import type { AppSummary } from '@/lib/app-summary'
import { routes } from '@/lib/routes'

type AppPageViewProps = {
  app: AppSummary
  /** The page `resolveAppPage` found for the address. */
  resolved: ResolvedAppPage
  /** The app's own status pill from its app bar read. */
  statusPill: ComponentProps<typeof AppShell>['statusPill']
}

/** Where to fix a Needs setup or Error app. */
function fixHrefFor(app: AppSummary): string | undefined {
  // A connected app whose last run failed is fixed by running it again from its own
  // first page, not by connecting again (#76).
  if (app.status === 'error' && app.connected) return routes.apps.page(app.id)
  if (app.admin.pages.some((p) => p.path === 'connect')) return routes.apps.connect(app.id)
  if (app.admin.pages.some((p) => p.path === 'settings')) return routes.apps.settings(app.id)
  return undefined
}

/**
 * An installed app's pages, Shopify style: `/apps/<pluginId>/<path>` inside the normal admin
 * shell (the listing when not installed). The manifest lists the pages; the admin registry
 * holds the components. Shared by the Next page and the SPA route.
 */
export default function AppPageView({ app, resolved, statusPill }: AppPageViewProps) {
  // Early returns
  if (resolved.kind === 'listing') {
    const entry = catalogueApp(app.id)
    return (
      <PageBody width="detail">
        <AppListing
          app={app}
          highlights={entry?.highlights ?? []}
          worksWith={entry?.worksWith ?? []}
        />
      </PageBody>
    )
  }
  const { registered, path, params } = resolved
  const Page = registered.pages[path]
  if (!Page) return null
  const settingsHref = app.admin.pages.some((p) => p.path === 'settings')
    ? routes.apps.settings(app.id)
    : undefined
  if (registered.fullPages?.includes(path)) {
    return (
      <PageBody>
        {registered.frameless?.includes(path) ? null : (
          <AppFrameBar
            appId={app.id}
            name={app.name}
            icon={app.admin.icon}
            settingsHref={settingsHref}
          />
        )}
        <Page params={params} />
      </PageBody>
    )
  }

  // Render logic
  const tabs = app.admin.pages.flatMap((p) =>
    p.navLabel ? [{ path: p.path, label: p.navLabel }] : [],
  )
  return (
    <AppShell
      appId={app.id}
      name={app.name}
      icon={app.admin.icon}
      statusPill={statusPill}
      status={app.status}
      problem={app.problem}
      fixHref={fixHrefFor(app)}
      // The "…" menu's Settings item: the app's own settings page, when it has one.
      hasSettings={settingsHref !== undefined}
      tabs={tabs}
      active={path}
      headerAction={registered.HeaderAction ? <registered.HeaderAction /> : undefined}
      ownHeader={registered.ownHeader?.includes(path) ?? false}
      ownSetup={registered.ownSetup?.includes(path) ?? false}
    >
      <Page params={params} />
    </AppShell>
  )
}
