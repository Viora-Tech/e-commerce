'use client'

import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** Under the Filters block's settings: the page that decides which filters there are (frame 68). */
export default function FiltersPageLink() {
  // Hooks
  const label = useCopy(customizeContent.filterSettings).link

  return (
    <a
      href={routes.apps.page('search', 'filters')}
      target="_blank"
      rel="noreferrer"
      className="mt-3 block w-fit rounded-sm text-xs text-foreground underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {label}
    </a>
  )
}
