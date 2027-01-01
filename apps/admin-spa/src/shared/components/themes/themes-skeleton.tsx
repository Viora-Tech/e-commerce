'use client'

import { Store } from '@commerce/ui/icons'
import { Card } from '@commerce/ui/shadcn/card'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { themesContent } from '@/data/themes'
import { themesPageContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/* Theme library rows drawn while the themes load. */
const ROWS = 2

/**
 * Online Store › Themes while the library loads (`themes/loading.tsx`), built from the loaded
 * page's parts: the real "Online Store" bar, Themes with the Add theme button's box, the Current
 * theme card and the Theme library with a few rows. Nothing moves when the themes arrive.
 */
export default function ThemesSkeleton() {
  // Hooks
  const copy = useCopy(themesContent.library)
  const page = useCopy(themesPageContent)

  // Render logic
  return (
    <PageBody aria-busy="true">
      <MarketsTopBar
        section={{ label: copy.section, href: routes.onlineStore.themes(), icon: Store }}
        actions={<Skeleton className="h-8 w-28 rounded-md" />}
      />
      <div className="mx-auto flex w-full max-w-[60.5rem] flex-col gap-4" aria-hidden="true">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl leading-tight font-semibold text-ink-strong">{page.title}</h2>
          <Skeleton className="h-8 w-28 rounded-md" />
        </div>
        <Card gap={5} inset={4} className="sm:flex-row">
          <Skeleton className="aspect-[2/1] w-full shrink-0 rounded-lg sm:w-80" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="mt-2 h-8 w-32 rounded-md" />
          </div>
        </Card>
        <Card gap="none" inset="none">
          <h3 className="px-4 py-3 text-card-title text-ink-strong">{page.library}</h3>
          {Array.from({ length: ROWS }, (_, i) => (
            <div
              key={`row-${i.toString()}`}
              className="flex flex-wrap items-center gap-x-3.5 gap-y-3 border-t border-border px-4 py-3"
            >
              <Skeleton className="aspect-video w-24 shrink-0 rounded-md" />
              <div className="flex min-w-0 flex-1 basis-48 flex-col gap-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3.5 w-56 max-w-full" />
              </div>
              <Skeleton className="h-8 w-32 rounded-md" />
            </div>
          ))}
        </Card>
      </div>
    </PageBody>
  )
}
