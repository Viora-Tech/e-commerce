import { inboxAgentQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import AgentPage from '@/components/inbox/agent/agent-page'
import InboxGate from '@/components/inbox/inbox-gate'

/** Inbox › Agent: the Next page's AgentPage, unchanged. */
export default function InboxAgentRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(inboxAgentQuery())

  // Render logic
  return (
    <InboxGate view={data}>
      {([settings, progress]) => (
        <AgentPage ai={settings.settings.ai} products={progress.activeProducts} />
      )}
    </InboxGate>
  )
}
