import { platformActorQuery } from '@spa/lib/platform-queries'
import RouteError from '@spa/pages/route-error'
import ShellPendingPlain from '@spa/pages/shell-pending-plain'
import PlatformLayout from '@spa/shell/platform-layout'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import { platformContent } from '@/data/platform'
import { getCopy } from '@/lib/copy-server'

/**
 * The Koomerce staff console, outside any store: the Next `(platform)/layout.tsx`. Anyone the
 * API's guard refuses gets the ordinary "Page not found", never a "forbidden".
 */
export const Route = createFileRoute('/platform')({
  beforeLoad: async ({ context }) => {
    try {
      await context.queryClient.ensureQueryData(platformActorQuery())
    } catch {
      throw notFound()
    }
  },
  loader: async () => ({ title: (await getCopy(platformContent)).brand }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? platformContent.brand }] }),
  component: PlatformLayout,
  pendingComponent: ShellPendingPlain,
  notFoundComponent: Missing,
  errorComponent: RouteError,
})
