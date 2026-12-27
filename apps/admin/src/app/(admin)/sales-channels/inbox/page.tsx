import { isInboxAvailable } from '@commerce/core/inbox'
import type { Metadata } from 'next'
import InboxGate from '@/components/inbox/inbox-gate'
import InboxHome from '@/components/inbox/inbox-home'
import { failed, read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'
import { inboxDays } from '@/lib/inbox-days'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Inbox' }

type PageProps = { searchParams: Promise<{ days?: string | string[] }> }

export default async function Page({ searchParams }: PageProps) {
  const days = inboxDays((await searchParams).days)
  const context = await serverContext()
  const view = await read(call(appRouter.inbox.settings.get, undefined, { context }))
  // The home's own reads only once the app is known to be there and readable.
  const home = failed(view)
    ? view
    : await read(
        Promise.all([
          call(appRouter.inbox.counts, undefined, { context }),
          call(appRouter.inbox.metrics, { days }, { context }),
          call(appRouter.inbox.quickReplies.list, undefined, { context }),
          storefrontOrigin(),
        ]),
      )
  return (
    <InboxGate view={home}>
      {([counts, metrics, replies, storefrontUrl]) =>
        failed(view) ? null : (
          <InboxHome
            settings={view.settings}
            availableNow={isInboxAvailable(view.settings, view.timeZone)}
            unread={counts.unread}
            quickReplies={replies.length}
            days={days}
            metrics={metrics}
            storefrontUrl={storefrontUrl}
          />
        )
      }
    </InboxGate>
  )
}
