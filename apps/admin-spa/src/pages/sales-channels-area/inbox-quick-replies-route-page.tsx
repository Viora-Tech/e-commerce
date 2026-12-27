import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import InboxGate from '@/components/inbox/inbox-gate'
import QuickRepliesPage from '@/components/inbox/quick-replies-page'

/** Inbox › Quick replies: the Next page's QuickRepliesPage, unchanged. */
export default function InboxQuickRepliesRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(inboxSettingsQuery())

  // Render logic
  return <InboxGate view={data}>{() => <QuickRepliesPage />}</InboxGate>
}
