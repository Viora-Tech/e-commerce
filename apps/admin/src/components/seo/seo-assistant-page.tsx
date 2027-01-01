'use client'

import type { SeoAssistantView } from '@commerce/core/seo-assistant-service'
import { useState } from 'react'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import { seoAssistantContent } from '@/data/seo-assistant'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import SeoAssistantEmpty from './seo-assistant-empty'
import SeoFixDialog, { type SeoFixTarget } from './seo-fix-dialog'
import SeoOpportunityList from './seo-opportunity-list'
import SeoStatTiles from './seo-stat-tiles'
import SeoTabs from './seo-tabs'

type SeoAssistantPageProps = {
  view: SeoAssistantView
  /** Write with AI is on for the store and allowed for this member. */
  aiOn: boolean
}

/**
 * Online store › SEO › Search opportunities, laid out as Booster SEO: summary tiles (pages, views,
 * clicks, position 4–15), then the list; before Google sends numbers, Booster's numbered
 * "Connect Google Search Console" checklist.
 *
 * Search opportunities: every product, collection and page Google showed,
 * biggest chance first, with "Fix with AI" for one or a selection. Nothing is saved until the
 * merchant applies the drafts in the dialog.
 */
export default function SeoAssistantPage({ view, aiOn }: SeoAssistantPageProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(seoAssistantContent)
  const fmt = useFormat()
  const [targets, setTargets] = useState<SeoFixTarget[]>([])

  // Event handlers
  const handleClose = () => setTargets([])
  const handleApplied = () => {
    setTargets([])
    router.refresh()
  }

  // Render logic
  const rows = view.state === 'ready' ? view.rows : []
  const tiles = [
    { id: 'pages', label: copy.tiles.pages, value: fmt.number(rows.length) },
    {
      id: 'views',
      label: copy.tiles.views,
      value: fmt.number(rows.reduce((n, r) => n + r.current.impressions, 0)),
    },
    {
      id: 'clicks',
      label: copy.tiles.clicks,
      value: fmt.number(rows.reduce((n, r) => n + r.current.clicks, 0)),
    },
    { id: 'band', label: copy.tiles.band, value: fmt.number(rows.filter((r) => r.inBand).length) },
  ]

  return (
    <PageBody>
      <PageHeader title={copy.title} subtitle={copy.subtitle} />
      <SeoTabs value="assistant" />
      {view.state === 'ready' ? <SeoStatTiles tiles={tiles} /> : null}
      {view.state === 'ready' ? (
        <SeoOpportunityList
          rows={view.rows}
          syncedAt={view.syncedAt}
          aiOn={aiOn}
          onFix={setTargets}
        />
      ) : (
        <SeoAssistantEmpty state={view.state} />
      )}
      {targets.length > 0 ? (
        <SeoFixDialog targets={targets} onClose={handleClose} onApplied={handleApplied} />
      ) : null}
    </PageBody>
  )
}
