import type { ReactNode } from 'react'
import InboxReadFailed from '@/components/inbox/inbox-read-failed'
import NotInstalled from '@/components/inbox/not-installed'
import PageBody from '@/components/layout/page-body'
import { failed, type ReadFailure } from '@/components/sales-channels/server-read'

type InboxGateProps<T extends object> = {
  /** The page's read: its answer, or why it failed (`read` from server-read). */
  view: T | ReadFailure
  /** The page itself, drawn from the answer. */
  children: (view: T) => ReactNode
}

/**
 * An Inbox page around its read: "Install Inbox" when the app is missing, "Could not load" on
 * any other failure, otherwise the page in the page body. Shared by the Next pages and the SPA
 * routes.
 */
export default function InboxGate<T extends object>({ view, children }: InboxGateProps<T>) {
  // Early returns
  if (view === 'not-installed') return <NotInstalled />
  if (failed(view)) return <InboxReadFailed failure={view} />

  // Render logic
  return <PageBody>{children(view)}</PageBody>
}
