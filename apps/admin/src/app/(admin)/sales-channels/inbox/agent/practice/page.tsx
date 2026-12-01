import { INBOX_TRAINING_CATEGORIES } from '@commerce/core/inbox'
import type { Metadata } from 'next'
import PracticePage from '@/components/inbox/agent/practice-page'
import InboxReadFailed from '@/components/inbox/inbox-read-failed'
import NotInstalled from '@/components/inbox/not-installed'
import PageBody from '@/components/layout/page-body'
import { failed, read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Practice scenarios' }

type PageProps = { searchParams: Promise<{ category?: string | string[] }> }

/** Inbox › Agent › Practice scenarios (`?category=support|store_policies|sales`, Support first). */
export default async function Page({ searchParams }: PageProps) {
  const asked = (await searchParams).category
  const category = INBOX_TRAINING_CATEGORIES.find((c) => c === asked) ?? 'support'
  const context = await serverContext()
  const progress = await read(call(appRouter.inbox.training.progress, undefined, { context }))
  if (progress === 'not-installed') return <NotInstalled />
  if (failed(progress)) return <InboxReadFailed failure={progress} />
  return (
    <PageBody>
      <PracticePage key={category} category={category} progress={progress} />
    </PageBody>
  )
}
