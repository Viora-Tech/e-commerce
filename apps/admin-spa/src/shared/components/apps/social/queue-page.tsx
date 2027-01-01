'use client'

import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { useSearchParams } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import CalendarView from './calendar-view'
import QueuePostRow from './queue-post-row'

type Tab = 'scheduled' | 'needs_approval' | 'published' | 'failed'
type View = 'list' | 'calendar'

type SocialQueuePageProps = Partial<AppPageProps> & {
  /** The view to open on; the `/calendar` address opens the Calendar. `?view=` wins. */
  view?: View
}

const TABS: Tab[] = ['scheduled', 'needs_approval', 'published', 'failed']

const asTab = (value: string | null): Tab =>
  TABS.includes(value as Tab) ? (value as Tab) : 'scheduled'

/**
 * Posts (SocialPilot's queue): the list; Calendar has its own sidebar item and address (owner,
 * 29 Nov 2026: keep them separate, no switch).
 * List shows segmented Scheduled, Needs approval, Published and Failed tabs with counts (Failed
 * turns red when any failed), each post with its status and one ⋯ menu of actions.
 */
export default function SocialQueuePage({ view: initialView = 'list' }: SocialQueuePageProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const search = useSearchParams()
  const view = initialView
  const [tab, setTab] = useState<Tab>(asTab(search.get('tab')))
  const { data, failed, retry } = useLoad(() => api.social.posts({ tab, limit: 100 }), [tab])
  const { data: stats, retry: recount } = useLoad(() => api.social.stats(), [])

  // Event handlers
  const handleChanged = () => {
    retry()
    recount()
  }

  // Render logic
  const q = copy.queue
  const failedCount = stats?.tabs.failed ?? 0
  const tabs = TABS.map((t) => ({
    value: t,
    label:
      t === 'failed' && failedCount > 0 ? (
        <>
          <span className="text-danger">{q.tabs[t]}</span>
          <span className="min-w-5 rounded-full bg-danger-soft px-1.5 text-center text-caption font-medium text-danger tabular-nums">
            {failedCount}
          </span>
        </>
      ) : (
        q.tabs[t]
      ),
    ...(stats && !(t === 'failed' && failedCount > 0) ? { count: stats.tabs[t] } : {}),
  }))

  return (
    // The calendar takes the page's full width (owner, 29 Nov 2026); the list keeps the column.
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-5',
        view === 'calendar' ? null : 'max-w-[60rem]',
      )}
    >
      <PageHeader
        title={q.title}
        summary={q.subtitle}
        actions={
          <Button
            nativeButton={false}
            render={<Link href={routes.apps.page('social', 'posts', 'new')} />}
          >
            <Plus />
            {copy.createPost}
          </Button>
        }
      />
      {stats && stats.readyOnX > 0 ? <NoticeBar>{q.readyOnX(stats.readyOnX)}</NoticeBar> : null}
      {view === 'calendar' ? (
        <CalendarView />
      ) : (
        <>
          <PillTabs
            variant="segmented"
            label={q.title}
            tabs={tabs}
            value={tab}
            onChange={setTab}
            className="self-start"
          />
          {failed ? (
            <LoadFailedState heading={copy.failedLoad} failed={failed} onRetry={retry} />
          ) : data ? (
            <DataCard flush>
              {data.length === 0 ? (
                <p className="px-5 py-10 text-center text-body text-muted-foreground">
                  {q.empty[tab]}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {data.map((p) => (
                    <QueuePostRow key={p.id} post={p} onChanged={handleChanged} />
                  ))}
                </ul>
              )}
            </DataCard>
          ) : (
            <DataCardSkeleton fields={0} lines={5} />
          )}
        </>
      )}
    </div>
  )
}
