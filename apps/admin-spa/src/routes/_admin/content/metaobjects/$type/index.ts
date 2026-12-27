import { entriesQuery } from '@spa/lib/content-queries'
import EntriesListPage from '@spa/pages/content-area/entries-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/metaobjects/[type]/loading'
import Missing from '@/app/(admin)/not-found'
import { metaobjectListContent } from '@/data/metaobjects'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/content/metaobjects/$type/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const [data, copy] = await Promise.all([
        context.queryClient.ensureQueryData(entriesQuery(params.type)),
        getCopy(metaobjectListContent),
      ])
      if (!data) throw notFound()
      return { title: copy.heading }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? metaobjectListContent.heading }],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: EntriesListPage,
})
