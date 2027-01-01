'use client'

import { siteConfig } from '@commerce/config/site'
import { CheckIcon, Download, ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import { appsContent } from '@/data/apps'
import { useCopy } from '@/hooks/use-copy'
import { permissionLines } from '@/lib/app-permissions'
import type { AppSummary } from '@/lib/app-summary'
import { routes } from '@/lib/routes'
import AppAccessList from './app-access-list'
import AppLogo from './app-logo'

type AppListingProps = {
  app: AppSummary
  /** Key points from the app's catalogue listing, shown under the description. */
  highlights?: readonly string[]
  /** What the app works with, from its catalogue listing. */
  worksWith?: readonly string[]
}

/**
 * Cards size to their content: DataCard is `h-full` (to fill dashboard grid cells), which in
 * these columns made the left card stretch to the right column's height and squeezed (and
 * clipped, the Card being `overflow-hidden`) the stacked cards on the right.
 */
const CARD = 'h-auto'

/** An app's listing (Figma "Apps / App listing"): what it does, what it can access, details, install. */
export default function AppListing({ app, highlights = [], worksWith = [] }: AppListingProps) {
  // Hooks
  const copy = useCopy(appsContent)

  // Render logic
  const category = app.category
    ? (copy.gallery.categories[app.category] ?? copy.gallery.categoryFallback(app.category))
    : null
  const maker = app.kind === 'connection' ? (app.company ?? '') : siteConfig.brand.name
  const byline =
    app.kind === 'connection' && app.company
      ? copy.byCompany(app.company)
      : copy.store.builtBy(maker)
  const lines = permissionLines(app, copy)
  const details = [
    { label: copy.listing.version, value: app.version },
    ...(category ? [{ label: copy.listing.category, value: category }] : []),
    { label: copy.listing.madeBy, value: maker },
    {
      label: copy.listing.type,
      value: app.kind === 'connection' ? copy.listing.typeConnection : copy.listing.typeBuiltin,
    },
  ]

  return (
    <>
      <PageHeader
        title={app.name}
        summary={`${byline}${category ? ` · ${category}` : ''}`}
        back={{ label: copy.listing.back, href: routes.apps.list() }}
        lead={{ kind: 'logo', node: <AppLogo id={app.id} icon={app.admin.icon} size={72} /> }}
        badges={
          <>
            <StatusChip className="h-5 text-period">{copy.version(app.version)}</StatusChip>
            {app.tested ? null : (
              <span title={copy.untestedHint}>
                <StatusChip tone="attention" className="h-5 text-period">
                  {copy.untested}
                </StatusChip>
              </span>
            )}
          </>
        }
        actions={
          app.installed ? (
            <>
              <StatusChip tone="success" className="h-8">
                <CheckIcon aria-hidden="true" />
                {copy.listing.installed}
              </StatusChip>
              <Button nativeButton={false} render={<Link href={routes.apps.page(app.id)} />}>
                {copy.open}
              </Button>
            </>
          ) : (
            <Button nativeButton={false} render={<Link href={routes.apps.install(app.id)} />}>
              <Download aria-hidden="true" />
              {copy.install}
            </Button>
          )
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23.5rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {app.description || highlights.length > 0 ? (
            <DataCard title={copy.listing.whatItDoes} className={CARD}>
              <div className="flex flex-col gap-4">
                {app.description ? (
                  <p className="text-body text-muted-foreground">{app.description}</p>
                ) : null}
                {highlights.length > 0 ? <CheckList items={highlights} /> : null}
              </div>
            </DataCard>
          ) : null}
          {worksWith.length > 0 ? (
            <DataCard title={copy.listing.worksWith} className={CARD}>
              <CheckList items={worksWith} />
            </DataCard>
          ) : null}
          {app.credits.length > 0 ? (
            <DataCard title={copy.listing.builtOn} className={CARD}>
              <ul className="flex flex-col gap-2">
                {app.credits.map((c) => (
                  <li key={c.url}>
                    <a
                      href={c.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-body text-ink-strong hover:text-primary"
                    >
                      {copy.creditLabel(c.name, c.license)}
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </DataCard>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <DataCard title={copy.listing.access} className={CARD}>
            <div className="flex flex-col gap-3.5">
              {lines.length > 0 ? <CheckList items={lines} /> : null}
              {app.access.resources.length > 0 ? <AppAccessList app={app} /> : null}
              <p className="rounded-[0.625rem] bg-muted px-3 py-2.5 text-body text-muted-foreground">
                {copy.permissions.nothingElse} {copy.listing.trust}
              </p>
            </div>
          </DataCard>
          <DataCard title={copy.listing.details} className={CARD}>
            <KeyValueList rows={details} variant="grid" />
          </DataCard>
        </div>
      </div>
    </>
  )
}

/** A short list with a check before each line (key points, works with, what it will do). */
function CheckList({ items }: { items: readonly string[] }) {
  // Render logic
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2 text-body text-muted-foreground">
          <CheckIcon className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  )
}
