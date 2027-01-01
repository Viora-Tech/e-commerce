'use client'

import { themesPageContent } from '@/data/themes-page'
import { useCopy, useFormat } from '@/hooks/use-copy'

type ThemeSavedLineProps = {
  at: Date | string
  /** Who saved it; null for themes saved before the name was kept. */
  by: string | null
  className?: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** "Saved 2 hours ago by Asha", "Saved 3 Nov": how long ago for a day, then the date. */
export default function ThemeSavedLine({ at, by, className }: ThemeSavedLineProps) {
  // Hooks
  const copy = useCopy(themesPageContent)
  const format = useFormat()

  // Render logic
  const recent = Date.now() - new Date(at).getTime() < DAY_MS
  const when = recent ? format.ago(at) : format.when(at)
  const saved = copy.saved(`${when.charAt(0).toLowerCase()}${when.slice(1)}`)
  return (
    // The server and the browser may read the clock a minute apart.
    <span className={className} title={format.dateTime(at)} suppressHydrationWarning>
      {by ? copy.savedBy(saved, by) : saved}
    </span>
  )
}
