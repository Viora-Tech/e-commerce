'use client'

import { appsContent } from '@/data/apps'
import { appsPagesContent } from '@/data/apps-pages'
import { useCopy } from '@/hooks/use-copy'
import type { StoreApp } from '@/lib/app-store'
import AppStoreCard from './app-store-card'

type AppStoreTopCardProps = {
  app: StoreApp
}

/**
 * Shopify's "Top marketing app" card: the category's promise on top, its first app to install
 * in a tinted row underneath.
 */
export default function AppStoreTopCard({ app }: AppStoreTopCardProps) {
  // Hooks
  const copy = useCopy(appsPagesContent)
  const apps = useCopy(appsContent)

  // Render logic
  const category = apps.gallery.categories[app.category] ?? apps.gallery.categoryFallback(app.category)
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-1 flex-col gap-1 p-4">
        <p className="text-body font-semibold text-foreground">{copy.store.top(category)}</p>
        <p className="text-body text-muted-foreground">
          {copy.store.topBody[app.category] ?? app.tagline}
        </p>
      </div>
      <AppStoreCard app={app} variant="row" />
    </div>
  )
}
