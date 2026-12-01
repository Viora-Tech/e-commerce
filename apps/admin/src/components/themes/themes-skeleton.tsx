'use client'

import { Store } from '@commerce/ui/icons'
import { Card } from '@commerce/ui/shadcn/card'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import PageBody from '@/components/layout/page-body'
import MarketsSection from '@/components/markets/markets-section'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/* Draft theme rows drawn while the themes load. */
const ROWS = 2

/**
 * Online Store › Themes while the library loads (`themes/loading.tsx`), built from the loaded
 * page's parts: the real "Online Store" bar, the live theme card (the storefront stage, then the
 * address line and its buttons), the Rollouts card and Draft themes with its real heading and a
 * few rows. Nothing moves when the themes arrive.
 */
export default function ThemesSkeleton() {
  // Hooks
  const copy = useCopy(themesContent.library)

  // Render logic
  return (
    <PageBody aria-busy="true">
      <MarketsTopBar
        section={{ label: copy.section, href: routes.onlineStore.themes(), icon: Store }}
        actions={<Skeleton className="h-8 w-28 rounded-md" />}
      />
      <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-6" aria-hidden="true">
        <Card gap="none" inset="none">
          <div className="flex justify-center border-b border-border bg-muted/40 px-6 pt-8 md:px-10">
            <div className="w-full max-w-[41rem] pb-10">
              <Skeleton className="aspect-[1440/1080] w-full rounded-b-none rounded-t-xl" />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 md:px-5">
            <div className="flex flex-col gap-1">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-24 rounded-md" />
              <Skeleton className="size-8 rounded-md" />
            </div>
          </div>
        </Card>
        <Skeleton className="h-28 w-full rounded-xl" />
        <MarketsSection
          title={copy.draftHeading}
          action={<Skeleton className="h-8 w-36 rounded-md" />}
        >
          <ul className="divide-y divide-border">
            {Array.from({ length: ROWS }, (_, i) => (
              <li
                key={`row-${i.toString()}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3 md:px-4"
              >
                <Skeleton className="aspect-[104/68] w-26 shrink-0 rounded-lg" />
                <div className="flex min-w-0 flex-1 basis-48 flex-col gap-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3.5 w-56 max-w-full" />
                </div>
                <div className="flex items-center gap-2">
                  <Skeleton className="h-8 w-20 rounded-md" />
                  <Skeleton className="h-8 w-24 rounded-md" />
                </div>
              </li>
            ))}
          </ul>
        </MarketsSection>
      </div>
    </PageBody>
  )
}
