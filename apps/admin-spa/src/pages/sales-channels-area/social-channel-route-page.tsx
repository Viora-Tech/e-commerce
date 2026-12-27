import { META, socialQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLocation, useParams } from '@tanstack/react-router'
import { failed } from '@/components/sales-channels/server-read'
import SocialChannelPage from '@/components/sales-channels/social-channel-page'
import ChannelReadFailed from './channel-read-failed'

const text = (v: unknown) => (typeof v === 'string' ? v : undefined)

/** One social channel (Meta or Google): the Next page's SocialChannelPage, unchanged. */
export default function SocialChannelRoutePage() {
  // Hooks
  const { channel } = useParams({ from: '/_admin/sales-channels/social/$channel/' })
  const surface = useLocation({ select: (l) => text((l.search as { surface?: unknown }).surface) })
  const { data } = useSuspenseQuery(
    socialQuery(
      channel === META ? META : 'google',
      typeof surface === 'string' ? surface : undefined,
    ),
  )

  // Early returns
  if (failed(data.data)) return <ChannelReadFailed failure={data.data} />

  // Render logic
  return <SocialChannelPage data={data.data} issues={data.issues} />
}
