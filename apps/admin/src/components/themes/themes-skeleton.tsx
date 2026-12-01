'use client'

import { Store } from '@commerce/ui/icons'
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
 * page's parts: the real "Online Store" bar, the live theme card (its picture, with the address
 * and buttons over it), the Rollouts card and Draft themes with its real heading and a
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
      <div className="mx-auto flex w-full max-w-[60.5rem] flex-col gap-10" aria-hidden="true">
        <Skeleton className="aspect-video w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <MarketsSection
          title={copy.draftHeading}
          action={<Skeleton className="h-8 w-36 rounded-md" />}
        >
          <ul>
            {Array.from({ length: ROWS }, (_, i) => (
              <li
                key={`row-${i.toString()}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4"
              >
                <Skeleton className="aspect-video w-32 shrink-0 rounded-lg" />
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
