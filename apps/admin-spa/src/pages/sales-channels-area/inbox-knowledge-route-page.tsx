import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import InboxGate from '@/components/inbox/inbox-gate'
import KnowledgePage from '@/components/inbox/knowledge-page'

/** Inbox › Knowledge base: the Next page's KnowledgePage, unchanged. */
export default function InboxKnowledgeRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(inboxSettingsQuery())

  // Render logic
  return (
    <InboxGate view={data}>
      {(v) => <KnowledgePage aiOn={v.settings.ai.mode !== 'off'} />}
    </InboxGate>
  )
}
