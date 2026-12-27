import type { Metadata } from 'next'
import InboxGate from '@/components/inbox/inbox-gate'
import KnowledgePage from '@/components/inbox/knowledge-page'
import { read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Knowledge base' }

export default async function Page() {
  const context = await serverContext()
  const view = await read(call(appRouter.inbox.settings.get, undefined, { context }))
  return (
    <InboxGate view={view}>
      {(v) => <KnowledgePage aiOn={v.settings.ai.mode !== 'off'} />}
    </InboxGate>
  )
}
