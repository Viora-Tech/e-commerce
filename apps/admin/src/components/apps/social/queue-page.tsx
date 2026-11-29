'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import QueuePostRow from './queue-post-row'

type Tab = 'scheduled' | 'needs_approval' | 'published' | 'failed'

const TABS: Tab[] = ['scheduled', 'needs_approval', 'published', 'failed']

const asTab = (value: string | null): Tab =>
  TABS.includes(value as Tab) ? (value as Tab) : 'scheduled'

/**
 * Posts (SocialPilot's queue): Scheduled, Needs approval, Published and Failed tabs, each post
 * with every account's result and its actions (edit, approve, try again, cancel, view).
 */
export default function SocialQueuePage() {
  // Hooks
  const copy = useCopy(socialContent)
  const search = useSearchParams()
  const [tab, setTab] = useState<Tab>(asTab(search.get('tab')))
  const { data, failed, retry } = useLoad(() => api.social.posts({ tab, limit: 100 }), [tab])

  // Render logic
  const q = copy.queue

  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-5">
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
      <PillTabs
        label={q.title}
        tabs={TABS.map((t) => ({ value: t, label: q.tabs[t] }))}
        value={tab}
        onChange={setTab}
      />
      {failed ? (
        <LoadFailedState heading={copy.failedLoad} failed={failed} onRetry={retry} />
      ) : data ? (
        <DataCard flush>
          {data.length === 0 ? (
            <p className="px-5 py-10 text-center text-body text-muted-foreground">{q.empty[tab]}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.map((p) => (
                <QueuePostRow key={p.id} post={p} onChanged={retry} />
              ))}
            </ul>
          )}
        </DataCard>
      ) : (
        <DataCardSkeleton fields={0} lines={5} />
      )}
    </div>
  )
}
