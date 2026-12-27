import { INBOX_TRAINING_CATEGORIES } from '@commerce/core/inbox'
import type { Metadata } from 'next'
import PracticePage from '@/components/inbox/agent/practice-page'
import InboxGate from '@/components/inbox/inbox-gate'
import { read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Practice scenarios' }

type PageProps = { searchParams: Promise<{ category?: string | string[] }> }

/** Inbox › Agent › Practice scenarios (`?category=support|store_policies|sales`, Support first). */
export default async function Page({ searchParams }: PageProps) {
  const asked = (await searchParams).category
  const category = INBOX_TRAINING_CATEGORIES.find((c) => c === asked) ?? 'support'
  const context = await serverContext()
  const progress = await read(call(appRouter.inbox.training.progress, undefined, { context }))
  return (
    <InboxGate view={progress}>
      {(p) => <PracticePage key={category} category={category} progress={p} />}
    </InboxGate>
  )
}
