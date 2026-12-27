import { entryQuery } from '@spa/lib/content-queries'
import EntryDetailPage from '@spa/pages/content-area/entry-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/metaobjects/[type]/[id]/loading'
import Missing from '@/app/(admin)/not-found'
import { metaobjectListContent } from '@/data/metaobjects'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/content/metaobjects/$type/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const [data, copy] = await Promise.all([
        context.queryClient.ensureQueryData(entryQuery(params.type, params.id)),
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
  component: EntryDetailPage,
})
