import type { Metadata } from 'next'
import AgentPage from '@/components/inbox/agent/agent-page'
import InboxGate from '@/components/inbox/inbox-gate'
import { read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Agent' }

/** Inbox › Agent: training, persona and capabilities, as in Shopify Inbox. */
export default async function Page() {
  const context = await serverContext()
  const view = await read(
    Promise.all([
      call(appRouter.inbox.settings.get, undefined, { context }),
      call(appRouter.inbox.training.progress, undefined, { context }),
    ]),
  )
  return (
    <InboxGate view={view}>
      {([settings, progress]) => (
        <AgentPage ai={settings.settings.ai} products={progress.activeProducts} />
      )}
    </InboxGate>
  )
}
