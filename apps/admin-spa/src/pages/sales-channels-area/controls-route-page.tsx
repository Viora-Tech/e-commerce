import { controlsQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ControlsPage from '@/components/sales-channels/controls-page'
import { failed } from '@/components/sales-channels/server-read'
import ChannelReadFailed from './channel-read-failed'

/** Agent controls: the Next page's ControlsPage, unchanged. */
export default function ControlsRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(controlsQuery())

  // Early returns
  if (failed(data.view)) return <ChannelReadFailed failure={data.view} />

  // Render logic
  return <ControlsPage view={data.view} collections={data.collections} />
}
