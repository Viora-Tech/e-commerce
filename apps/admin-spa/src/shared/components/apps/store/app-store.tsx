'use client'

import { appStoreUrl } from '@commerce/config/site'
import { ExternalLink, Search } from '@commerce/ui/icons'
import { Input } from '@commerce/ui/shadcn/input'
import { type ReactNode, useState } from 'react'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import { appsContent } from '@/data/apps'
import { appsPagesContent } from '@/data/apps-pages'
import { useCopy } from '@/hooks/use-copy'
import { filterStoreApps, type StoreApp, storeCategories, storeSections } from '@/lib/app-store'
import { routes } from '@/lib/routes'
import AppStoreCard from './app-store-card'
import AppStoreTopCard from './app-store-top-card'

type AppStoreProps = {
  apps: StoreApp[]
  /** `/apps/store?category=shipping`: open on one category. */
  initialCategory?: string | null
}

const GRID = 'grid gap-4 md:grid-cols-2'

/**
 * `/apps/store`: browsing apps to add, as Shopify's App Store home and its "Picked for you"
 * (owner, 1 Dec 2026): a search box and category pills; then the top app of three categories,
 * more apps from other companies, and our own apps; a search or a category shows the matching
 * apps instead. Each card installs through `/apps/install?app=<id>`. Real apps only.
 */
export default function AppStore({ apps, initialCategory = null }: AppStoreProps) {
  // Hooks
  const copy = useCopy(appsPagesContent)
  const appsCopy = useCopy(appsContent)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(initialCategory)

  // Helpers
  const label = (slug: string) =>
    appsCopy.gallery.categories[slug] ?? appsCopy.gallery.categoryFallback(slug)

  // Render logic
  const categories = storeCategories(apps)
  const browsing = query.trim() !== '' || category !== null
  const shown = filterStoreApps(apps, query.trim(), category)
  const sections = storeSections(apps)

  return (
    <PageBody width="settings">
      <PageHeader
        title={copy.store.title}
        summary={copy.store.summary(apps.length)}
        back={{ label: copy.store.back, href: routes.apps.list() }}
      />
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            size="lg"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={copy.store.search}
            aria-label={copy.store.search}
            className="pl-9"
          />
        </div>
        <div className="overflow-x-auto">
          <PillTabs<string | null>
            label={copy.store.title}
            value={category}
            onChange={setCategory}
            tabs={[
              { value: null, label: copy.store.all },
              ...categories.map((c) => ({ value: c, label: label(c) })),
            ]}
          />
        </div>
      </div>

      {browsing ? (
        <Section title={copy.store.results(shown.length)}>
          {shown.length === 0 ? (
            <EmptyState
              variant="page"
              icon={Search}
              heading={copy.store.empty.heading(query.trim())}
              body={copy.store.empty.body}
            />
          ) : (
            <div className={GRID}>
              {shown.map((a) => (
                <AppStoreCard key={a.id} app={a} />
              ))}
            </div>
          )}
        </Section>
      ) : (
        <>
          {sections.top.length > 0 ? (
            <Section title={copy.store.picked}>
              <div className="grid gap-4 md:grid-cols-3">
                {sections.top.map((a) => (
                  <AppStoreTopCard key={a.id} app={a} />
                ))}
              </div>
            </Section>
          ) : null}
          {sections.more.length > 0 ? (
            <Section title={copy.store.more}>
              <div className={GRID}>
                {sections.more.map((a) => (
                  <AppStoreCard key={a.id} app={a} />
                ))}
              </div>
            </Section>
          ) : null}
          {sections.ours.length > 0 ? (
            <Section title={copy.store.madeBy}>
              <div className={GRID}>
                {sections.ours.map((a) => (
                  <AppStoreCard key={a.id} app={a} />
                ))}
              </div>
            </Section>
          ) : null}
        </>
      )}

      <p className="text-body text-muted-foreground">
        {copy.store.discover}{' '}
        <a
          href={appStoreUrl()}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-foreground underline underline-offset-2 hover:text-primary"
        >
          {copy.store.discoverLink}
          <ExternalLink className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{appsCopy.appStore.newTab}</span>
        </a>
      </p>
    </PageBody>
  )
}

/** A titled block of the store page ("Picked for you", "Made by …"). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  // Render logic
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-card-title text-ink-strong">{title}</h2>
      {children}
    </section>
  )
}
