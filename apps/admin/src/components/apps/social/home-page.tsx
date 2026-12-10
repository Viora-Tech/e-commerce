'use client'

import { Plus, XLogo } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import StatStrip from '@/components/layout/stat-strip'
import { socialContent } from '@/data/social'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import AccountsSummaryCard from './accounts-summary-card'
import RoutineSummaryCard from './routine-summary-card'
import UpcomingCard from './upcoming-card'

/** Everything Home reads, in one go. */
async function loadHome() {
  const [stats, upcoming, accounts, automations] = await Promise.all([
    api.social.stats(),
    api.social.posts({ tab: 'scheduled', limit: 5 }),
    api.social.accounts(),
    api.social.automations(),
  ])
  return { stats, upcoming, accounts, automations }
}

const postsTab = (tab: string) => `${routes.apps.page('social', 'posts')}?tab=${tab}`

/**
 * Social posting's Home: a first-run card until something is connected, alerts for failed and
 * waiting posts, the month's counts, then what is coming up, the routine and the accounts, each
 * in its own card.
 */
export default function SocialHomePage() {
  // Hooks
  const copy = useCopy(socialContent)
  const f = useFormat()
  const { data, failed, retry } = useLoad(loadHome, [])

  // Render logic
  const h = copy.home
  // Four zeros on a fresh install say nothing: the counts show once the store has a post.
  const hasPosts = data ? Object.values(data.stats.tabs).some((n) => n > 0) : false
  const fresh = data ? data.accounts.length === 0 && data.automations.length === 0 : false

  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-5">
      <PageHeader
        title={h.title}
        summary={h.subtitle}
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
      {failed ? (
        <LoadFailedState size="page" heading={copy.failedLoad} failed={failed} onRetry={retry} />
      ) : data ? (
        <>
          {fresh ? (
            <DataCard
              title={h.getStartedTitle}
              footer={
                <Button
                  nativeButton={false}
                  render={<Link href={routes.apps.page('social', 'welcome')} />}
                >
                  {h.getStarted}
                </Button>
              }
            >
              <p className="text-body text-muted-foreground">{h.getStartedBody}</p>
            </DataCard>
          ) : null}
          {data.stats.failed > 0 ? (
            <NoticeBar
              action={
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href={postsTab('failed')} />}
                >
                  {h.seeFailed}
                </Button>
              }
            >
              {h.failedNotice(data.stats.failed)}
            </NoticeBar>
          ) : null}
          {data.stats.needsApproval > 0 ? (
            <NoticeBar
              action={
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href={postsTab('needs_approval')} />}
                >
                  {h.review}
                </Button>
              }
            >
              {h.approvalNotice(data.stats.needsApproval)}
            </NoticeBar>
          ) : null}
          {data.stats.readyOnX > 0 ? (
            <NoticeBar
              action={
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href={postsTab('scheduled')} />}
                >
                  <XLogo />
                  {h.postToX}
                </Button>
              }
            >
              {h.readyOnXNotice(data.stats.readyOnX)}
            </NoticeBar>
          ) : null}
          {hasPosts ? (
            <StatStrip
              tiles={[
                {
                  id: 'published',
                  label: h.tiles.published,
                  value: f.number(data.stats.publishedThisMonth),
                  note: h.tiles.publishedNote,
                },
                {
                  id: 'scheduled',
                  label: h.tiles.scheduled,
                  value: f.number(data.stats.scheduled),
                  note: h.tiles.scheduledNote,
                },
                {
                  id: 'approval',
                  label: h.tiles.approval,
                  value: f.number(data.stats.needsApproval),
                  note: h.tiles.approvalNote,
                },
                {
                  id: 'failed',
                  label: h.tiles.failed,
                  value: f.number(data.stats.failed),
                  note: h.tiles.failedNote,
                },
              ]}
            />
          ) : null}
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <UpcomingCard posts={data.upcoming} />
            <div className="flex flex-col gap-5">
              <RoutineSummaryCard automations={data.automations} />
              <AccountsSummaryCard accounts={data.accounts} />
            </div>
          </div>
        </>
      ) : (
        <>
          <StatStrip tiles={[]} loading placeholders={4} />
          <DataCardSkeleton fields={0} lines={4} />
        </>
      )}
    </div>
  )
}
