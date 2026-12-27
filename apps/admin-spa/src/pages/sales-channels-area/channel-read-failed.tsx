import ReadFailedPage from '@/components/sales-channels/read-failed-page'
import type { ReadFailure } from '@/components/sales-channels/server-read'
import { salesChannelsContent } from '@/data/sales-channels'
import { salesChannelsLoadContent } from '@/data/sales-channels-load'
import { useCopy } from '@/hooks/use-copy'

type ChannelReadFailedProps = { failure: ReadFailure }

/** A Sales channels page whose read failed, with the words the Next pages pass. */
export default function ChannelReadFailed({ failure }: ChannelReadFailedProps) {
  // Hooks
  const copy = useCopy(salesChannelsContent.unavailable)
  const load = useCopy(salesChannelsLoadContent)

  // Render logic
  return <ReadFailedPage failure={failure} heading={load.failed} noAccess={copy} />
}
