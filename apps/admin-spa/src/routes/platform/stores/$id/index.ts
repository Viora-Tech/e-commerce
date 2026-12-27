import { platformStoreQuery } from '@spa/lib/platform-queries'
import PlatformStorePage from '@spa/pages/platform-area/platform-store-page'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/platform/stores/$id/')({
  loader: async ({ context, params }) => {
    const detail = await context.queryClient.ensureQueryData(platformStoreQuery(params.id))
    if (!detail) throw notFound()
  },
  notFoundComponent: Missing,
  component: PlatformStorePage,
})
