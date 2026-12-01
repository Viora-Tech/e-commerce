import type { Metadata } from 'next'
import AgentPage from '@/components/inbox/agent/agent-page'
import InboxReadFailed from '@/components/inbox/inbox-read-failed'
import NotInstalled from '@/components/inbox/not-installed'
import PageBody from '@/components/layout/page-body'
import { failed, read } from '@/components/sales-channels/server-read'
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
  if (view === 'not-installed') return <NotInstalled />
  if (failed(view)) return <InboxReadFailed failure={view} />
  const [settings, progress] = view
  return (
    <PageBody>
      <AgentPage ai={settings.settings.ai} products={progress.activeProducts} />
    </PageBody>
  )
}
