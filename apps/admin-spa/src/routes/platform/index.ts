import { platformOverviewQuery } from '@spa/lib/platform-queries'
import PlatformOverviewPage from '@spa/pages/platform-area/platform-overview-page'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/platform/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(platformOverviewQuery()),
  component: PlatformOverviewPage,
})
