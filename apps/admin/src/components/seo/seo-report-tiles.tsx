'use client'

import type { SeoReport } from '@commerce/core'
import { seoReportContent } from '@/data/seo-report'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { scoreBand } from '@/lib/score'
import SeoStatTiles, { type SeoStatTile } from './seo-stat-tiles'

type SeoReportTilesProps = {
  report: SeoReport
}

const SEVERITIES = ['high', 'medium', 'low'] as const
const RESOURCES = ['product', 'collection', 'page', 'menu'] as const
const BAND_TONE = { good: 'success', fair: 'warning', poor: 'danger' } as const

/**
 * The report's summary as Booster SEO's tiles: the score, issues by impact, then issues by area.
 */
export default function SeoReportTiles({ report }: SeoReportTilesProps) {
  // Hooks
  const copy = useCopy(seoReportContent.score)
  const fmt = useFormat()

  // Helpers
  const count = (match: (i: SeoReport['issues'][number]) => boolean) =>
    fmt.number(report.issues.filter(match).length)

  // Render logic
  const band = scoreBand(report.score)
  const tiles: SeoStatTile[] = [
    {
      id: 'score',
      label: copy.label,
      value: fmt.number(report.score),
      note: copy.note(copy.outOf, copy[band]),
      tone: BAND_TONE[band],
    },
    ...SEVERITIES.map((s) => ({
      id: s,
      label: copy.tiles[s],
      value: count((i) => i.severity === s),
      ...(s === 'high' && report.issues.some((i) => i.severity === 'high')
        ? { tone: 'danger' as const }
        : {}),
    })),
    ...RESOURCES.map((r) => ({
      id: r,
      label: copy.tiles[r],
      value: count((i) => i.resource === r),
    })),
  ]

  return <SeoStatTiles tiles={tiles} />
}
