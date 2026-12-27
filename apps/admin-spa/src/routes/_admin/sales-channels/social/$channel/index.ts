import { isMetaChannel, isSocialChannel } from '@commerce/core/sales-channels'
import { META, socialQuery } from '@spa/lib/sales-channels-queries'
import SocialChannelRoutePage from '@spa/pages/sales-channels-area/social-channel-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/social/[channel]/loading'
import { salesChannelsContent } from '@/data/sales-channels'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/sales-channels/social/$channel/')({
  // The Meta tab (`?surface=`) picks what the page reads.
  loaderDeps: ({ search }) => {
    const s = search as { surface?: unknown; connect?: unknown }
    return {
      surface: typeof s.surface === 'string' ? s.surface : undefined,
      connect: typeof s.connect === 'string' ? s.connect : undefined,
    }
  },
  loader: ({ context, params: { channel }, deps }) => {
    // Old links (`/social/instagram`, Meta's own callback) land on the Meta page's tab.
    if (isMetaChannel(channel)) {
      const to = new URLSearchParams({ surface: channel })
      if (deps.connect) to.set('connect', deps.connect)
      throw redirect({ href: `${routes.salesChannels.socialMeta()}?${to}` })
    }
    if (channel !== META && !isSocialChannel(channel)) throw notFound()
    return storeGuard(() =>
      context.queryClient.ensureQueryData(
        socialQuery(channel === META ? META : 'google', deps.surface),
      ),
    )
  },
  head: ({ params: { channel } }) => ({
    meta: [
      {
        title:
          channel === META
            ? salesChannelsContent.socialPage.meta.navTitle
            : isSocialChannel(channel)
              ? salesChannelsContent.social[channel].name
              : 'Social media',
      },
    ],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: SocialChannelRoutePage,
})
