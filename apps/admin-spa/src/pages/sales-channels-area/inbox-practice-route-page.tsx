import { INBOX_TRAINING_CATEGORIES } from '@commerce/core/inbox'
import { inboxTrainingQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import PracticePage from '@/components/inbox/agent/practice-page'
import InboxGate from '@/components/inbox/inbox-gate'

const text = (v: unknown) => (typeof v === 'string' ? v : undefined)

/** Inbox › Agent › Practice scenarios: the Next page's PracticePage, unchanged. */
export default function InboxPracticeRoutePage() {
  // Hooks
  const asked = useLocation({ select: (l) => text((l.search as { category?: unknown }).category) })
  const { data } = useSuspenseQuery(inboxTrainingQuery())

  // Render logic
  const category = INBOX_TRAINING_CATEGORIES.find((c) => c === asked) ?? 'support'
  return (
    <InboxGate view={data}>
      {(progress) => <PracticePage key={category} category={category} progress={progress} />}
    </InboxGate>
  )
}
