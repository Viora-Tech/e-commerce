import { definitionQuery, definitionsQuery } from '@spa/lib/content-queries'
import DefinitionEditPage from '@spa/pages/content-area/definition-edit-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/metaobjects/[type]/definition/loading'
import Missing from '@/app/(admin)/not-found'
import { metaobjectListContent } from '@/data/metaobjects'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/content/metaobjects/$type/definition/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const [definition, , copy] = await Promise.all([
        context.queryClient.ensureQueryData(definitionQuery(params.type)),
        context.queryClient.ensureQueryData(definitionsQuery()),
        getCopy(metaobjectListContent),
      ])
      if (!definition) throw notFound()
      return { title: copy.heading }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? metaobjectListContent.heading }],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: DefinitionEditPage,
})
