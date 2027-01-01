'use client'

import { siteConfig } from '@commerce/config/site'
import { CheckIcon, Download, Eye, Lock, Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import AppLogo from '@/components/apps/app-logo'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import { appsContent } from '@/data/apps'
import { appsPagesContent } from '@/data/apps-pages'
import { installedAppsContent } from '@/data/installed-apps'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { openHref, resourceLabel } from '@/lib/app-access'
import { permissionLines } from '@/lib/app-permissions'
import { planName } from '@/lib/app-price'
import type { AppSummary } from '@/lib/app-summary'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import InstallFlow from './install-flow'

type AppInstallPageProps = {
  app: AppSummary
}

const CARD = 'h-auto'

/**
 * `/apps/install?app=<id>` as Shopify's install page (owner, 1 Dec 2026): the app's icon, name
 * and maker, what it will be able to view and edit (from its declared access), what it adds,
 * what leaves the store, the plan or price, then Cancel and Install. An app that is paid for
 * first, or connects an account first, continues in the install dialog (buy, or connect then
 * done); any other app installs here and opens.
 */
export default function AppInstallPage({ app }: AppInstallPageProps) {
  // Hooks
  const copy = useCopy(appsPagesContent)
  const apps = useCopy(appsContent)
  const installed = useCopy(installedAppsContent)
  const fmt = useFormat()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [flow, setFlow] = useState<AppSummary[] | null>(null)

  // Event handlers
  const handleInstall = async () => {
    // Paying, or connecting the account, runs in the install dialog (it installs at the end).
    if (app.billing.state === 'buy' || app.connectsIn === 'flow') {
      setFlow([app])
      return
    }
    setBusy(true)
    try {
      await api.apps.install({ id: app.id })
      const fresh = (await api.apps.list()).find((a) => a.id === app.id) ?? app
      toast.success(apps.installedToast(app.name))
      router.push(openHref(fresh) ?? routes.apps.list())
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.install.failed))
      setBusy(false)
    }
  }

  const handleFlowClosed = () => {
    setFlow(null)
    router.refresh()
  }

  // Render logic
  const maker = app.kind === 'connection' ? (app.company ?? '') : siteConfig.brand.name
  const category = app.category
    ? (apps.gallery.categories[app.category] ?? apps.gallery.categoryFallback(app.category))
    : null
  const view = app.access.resources.filter((r) => r.level === 'read')
  const edit = app.access.resources.filter((r) => r.level !== 'read')
  const lines = permissionLines(app, apps)
  const billing = app.billing
  const priceNote =
    billing.state === 'free'
      ? copy.install.free
      : billing.state === 'included'
        ? copy.install.included(planName(billing.plan))
        : billing.state === 'bought'
          ? copy.install.bought(fmt.date(billing.until))
          : copy.install.buy(fmt.money(billing.pricePaise), planName(billing.includedFrom))
  const label =
    billing.state === 'buy'
      ? copy.install.buyAndInstall
      : app.connectsIn === 'flow'
        ? copy.install.connectAndInstall
        : copy.install.install
  const actions = (
    <>
      <Button variant="outline" nativeButton={false} render={<Link href={routes.apps.store()} />}>
        {copy.install.cancel}
      </Button>
      <Button loading={busy} onClick={() => void handleInstall()}>
        <Download aria-hidden="true" />
        {label}
      </Button>
    </>
  )

  return (
    <PageBody width="form">
      <PageHeader
        title={copy.install.title(app.name)}
        summary={`${copy.install.by(maker)}${category ? ` · ${category}` : ''}`}
        back={{ label: copy.install.back, href: routes.apps.store() }}
        lead={{ kind: 'logo', node: <AppLogo id={app.id} icon={app.admin.icon} size={72} /> }}
        badges={
          app.tested ? null : (
            <StatusChip tone="attention" className="h-5 text-period">
              {apps.untested}
            </StatusChip>
          )
        }
        actions={actions}
      />
      {app.access.resources.length > 0 ? (
        <DataCard title={copy.install.access} className={CARD}>
          <div className="flex flex-col gap-5">
            {view.length > 0 ? (
              <AccessGroup
                icon={<Eye className="size-4" aria-hidden="true" />}
                heading={copy.install.view}
                rows={view.map((r) => ({ name: resourceLabel(r.resource, installed), why: r.why }))}
              />
            ) : null}
            {edit.length > 0 ? (
              <AccessGroup
                icon={<Pencil className="size-4" aria-hidden="true" />}
                heading={copy.install.viewEdit}
                rows={edit.map((r) => ({ name: resourceLabel(r.resource, installed), why: r.why }))}
              />
            ) : null}
          </div>
        </DataCard>
      ) : null}
      {lines.length > 0 ? (
        <DataCard title={copy.install.does} className={CARD}>
          <ul className="flex flex-col gap-2.5">
            {lines.map((line) => (
              <li key={line} className="flex items-start gap-2 text-body text-muted-foreground">
                <CheckIcon className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </DataCard>
      ) : null}
      <DataCard title={copy.install.privacy} className={CARD}>
        <div className="flex flex-col gap-3">
          {app.access.shares.length > 0 ? (
            <>
              <p className="text-body font-medium text-foreground">
                {copy.install.shares(maker)}
              </p>
              <ul className="flex flex-col divide-y divide-border">
                {app.access.shares.map((s) => (
                  <li key={`${s.when}-${s.what}`} className="flex flex-col gap-0.5 py-2.5 first:pt-0">
                    <span className="text-body text-foreground">{s.what}</span>
                    <span className="text-caption text-muted-foreground">{s.when}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-body text-muted-foreground">{copy.install.noShares}</p>
          )}
          <p className="flex items-center gap-2 rounded-[0.625rem] bg-muted px-3 py-2.5 text-body text-muted-foreground">
            <Lock className="size-4 shrink-0" aria-hidden="true" />
            {copy.install.nothingElse}
          </p>
        </div>
      </DataCard>
      <DataCard title={copy.install.plan} className={CARD}>
        <div className="flex flex-col gap-2">
          <p className="text-body text-foreground">{priceNote}</p>
          {app.connectsIn === 'flow' ? (
            <p className="text-body text-muted-foreground">{copy.install.connectFirst(maker)}</p>
          ) : null}
        </div>
      </DataCard>
      <div className="flex justify-end gap-2">{actions}</div>
      <InstallFlow
        appId={flow ? app.id : null}
        apps={flow}
        confirmed
        onClose={handleFlowClosed}
        onInstalled={() => router.refresh()}
      />
    </PageBody>
  )
}

/** One of Shopify's access groups: "View store data" or "View and edit store data". */
function AccessGroup({
  icon,
  heading,
  rows,
}: {
  icon: ReactNode
  heading: string
  rows: { name: string; why: string }[]
}) {
  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-body font-medium text-foreground">
        {icon}
        {heading}
      </p>
      <ul className="flex flex-col gap-2 pl-6">
        {rows.map((r) => (
          <li key={r.name} className="flex flex-col gap-0.5">
            <span className="text-body text-foreground">{r.name}</span>
            {r.why ? <span className="text-caption text-muted-foreground">{r.why}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
