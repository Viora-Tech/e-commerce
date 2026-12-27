import { definitionsQuery } from '@spa/lib/content-queries'
import DefinitionsListPage from '@spa/pages/content-area/definitions-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/metaobjects/loading'
import Missing from '@/app/(admin)/not-found'
import { metaobjectListContent } from '@/data/metaobjects'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/content/metaobjects/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, copy] = await Promise.all([
        context.queryClient.ensureQueryData(definitionsQuery()),
        getCopy(metaobjectListContent),
      ])
      return { title: copy.heading }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? metaobjectListContent.heading }],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: DefinitionsListPage,
})
