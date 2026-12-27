import { pageContentQuery } from '@spa/lib/online-store-queries'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/online-store/pages/[id]/loading'

/** The old standalone page builder's address now opens the page's template in Customize. */
export const Route = createFileRoute('/_admin/online-store/pages/$id/content/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const href = await context.queryClient.fetchQuery(pageContentQuery(params.id))
      if (!href) throw notFound()
      throw redirect({ href })
    }),
  head: () => ({ meta: [{ title: 'Page' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
})
