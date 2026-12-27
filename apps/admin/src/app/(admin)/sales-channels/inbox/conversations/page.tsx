import type { Metadata } from 'next'
import ConversationsPage from '@/components/inbox/conversations/conversations-page'
import InboxGate from '@/components/inbox/inbox-gate'
import { read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Conversations' }

type Props = { searchParams: Promise<{ id?: string | string[]; view?: string | string[] }> }

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : null)

export default async function Page({ searchParams }: Props) {
  const context = await serverContext()
  const view = await read(call(appRouter.inbox.settings.get, undefined, { context }))
  const params = await searchParams
  return (
    <InboxGate view={view}>
      {() => <ConversationsPage initialView={one(params.view)} initialId={one(params.id)} />}
    </InboxGate>
  )
}
