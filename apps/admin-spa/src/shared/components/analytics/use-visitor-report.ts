'use client'

import { useEffect, useState } from 'react'
import { type RangeState, toHomeRange } from '@/lib/analytics-range'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

export type VisitorReport = Awaited<ReturnType<typeof api.umami.report>>

/**
 * The Umami app's visitor report for the page's range (devices, countries, referrers, landing
 * pages); null while it loads. An unreachable Umami reads as an `error` view, never a throw.
 */
export function useVisitorReport(range: RangeState): VisitorReport | null {
  const [view, setView] = useState<VisitorReport | null>(null)
  const { from, to } = toHomeRange(range)

  useEffect(() => {
    let live = true
    setView(null)
    api.umami
      .report({ range: { key: 'custom', from, to } })
      .then((next) => {
        if (live) setView(next)
      })
      .catch((err: unknown) => {
        if (live) setView({ state: 'error', message: errorText(err, '') })
      })
    return () => {
      live = false
    }
  }, [from, to])

  return view
}
