'use client'

import { Download } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import AppLogo from '@/components/apps/app-logo'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { appsContent } from '@/data/apps'
import { appsPagesContent } from '@/data/apps-pages'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { planName } from '@/lib/app-price'
import type { StoreApp } from '@/lib/app-store'
import { routes } from '@/lib/routes'

type AppStoreCardProps = {
  app: StoreApp
  /** `row`: the footer row of a "Top … app" card (no tagline, no border of its own). */
  variant?: 'card' | 'row'
}

/**
 * One app on the App Store (Shopify's "Picked for you" card): its icon, name, price for this
 * store and category, a two-line tagline, and the round Install button at the right; an
 * installed app shows Open instead. The name opens its listing.
 */
export default function AppStoreCard({ app, variant = 'card' }: AppStoreCardProps) {
  // Hooks
  const copy = useCopy(appsPagesContent)
  const apps = useCopy(appsContent)
  const fmt = useFormat()

  // Render logic
  const billing = app.billing
  const price =
    billing.state === 'free'
      ? copy.store.free
      : billing.state === 'included'
        ? copy.store.included(planName(billing.plan))
        : billing.state === 'bought'
          ? copy.store.bought
          : copy.store.paid(fmt.money(billing.pricePaise))
  const category = apps.gallery.categories[app.category] ?? apps.gallery.categoryFallback(app.category)
  const row = variant === 'row'

  return (
    <div
      className={cn(
        'flex items-start gap-3',
        row ? 'bg-muted/60 px-4 py-3' : 'rounded-lg border border-border bg-card p-4',
      )}
    >
      <AppLogo id={app.id} icon={app.icon} size={44} className="size-10 rounded-[0.625rem]" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link
          href={routes.apps.page(app.id)}
          className="truncate text-body font-medium text-foreground hover:underline"
        >
          {app.name}
        </Link>
        <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
          <span className="truncate">
            {price} · {category}
          </span>
          {app.installed ? (
            <StatusChip tone="success" className="h-4.5 shrink-0 text-period">
              {copy.store.installed}
            </StatusChip>
          ) : null}
        </span>
        {row || !app.tagline ? null : (
          <p className="line-clamp-2 text-body text-muted-foreground">{app.tagline}</p>
        )}
      </div>
      {app.installed ? (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 self-center"
          nativeButton={false}
          render={<Link href={routes.apps.page(app.id)} aria-label={copy.store.open(app.name)} />}
        >
          {apps.open}
        </Button>
      ) : (
        <Button
          size="icon-sm"
          variant="outline"
          className="shrink-0 self-center rounded-full"
          nativeButton={false}
          render={<Link href={routes.apps.install(app.id)} aria-label={copy.store.install(app.name)} />}
        >
          <Download aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}
