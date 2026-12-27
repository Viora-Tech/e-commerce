import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import ConversationsPage from '@/components/inbox/conversations/conversations-page'
import InboxGate from '@/components/inbox/inbox-gate'

const one = (v: unknown) => (typeof v === 'string' ? v : null)

/** Inbox › Conversations: the Next page's ConversationsPage, unchanged. */
export default function InboxConversationsRoutePage() {
  // Hooks
  const search = useLocation({ select: (l) => l.search as { id?: unknown; view?: unknown } })
  const { data } = useSuspenseQuery(inboxSettingsQuery())

  // Render logic
  return (
    <InboxGate view={data}>
      {() => <ConversationsPage initialView={one(search.view)} initialId={one(search.id)} />}
    </InboxGate>
  )
}
