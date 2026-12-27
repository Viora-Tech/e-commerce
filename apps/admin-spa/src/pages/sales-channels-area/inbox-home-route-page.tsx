import { isInboxAvailable } from '@commerce/core/inbox'
import { inboxHomeQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import InboxGate from '@/components/inbox/inbox-gate'
import InboxHome from '@/components/inbox/inbox-home'
import { failed } from '@/components/sales-channels/server-read'

/** Inbox: the Next page's InboxHome, unchanged, for the period in the address. */
export default function InboxHomeRoutePage() {
  // Hooks
  const days = useLocation({ select: (l) => (l.search as { days?: string | string[] }).days })
  const { data } = useSuspenseQuery(inboxHomeQuery(days))

  // Render logic
  const { view } = data
  return (
    <InboxGate view={data.home}>
      {([counts, metrics, replies, storefrontUrl]) =>
        failed(view) ? null : (
          <InboxHome
            settings={view.settings}
            availableNow={isInboxAvailable(view.settings, view.timeZone)}
            unread={counts.unread}
            quickReplies={replies.length}
            days={data.days}
            metrics={metrics}
            storefrontUrl={storefrontUrl}
          />
        )
      }
    </InboxGate>
  )
}
