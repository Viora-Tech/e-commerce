'use client'

import ReadFailedPage from '@/components/sales-channels/read-failed-page'
import type { ReadFailure } from '@/components/sales-channels/server-read'
import { inboxContent } from '@/data/inbox'
import { useCopy } from '@/hooks/use-copy'

type InboxReadFailedProps = { failure: ReadFailure }

/** An Inbox page whose server read failed: "Could not load the inbox" with Try again, or no access. */
export default function InboxReadFailed({ failure }: InboxReadFailedProps) {
  // Hooks
  const copy = useCopy(inboxContent)

  // Render logic
  return <ReadFailedPage failure={failure} heading={copy.loadFailed} />
}
