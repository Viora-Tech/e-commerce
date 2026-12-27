import { definitionsQuery } from '@spa/lib/content-queries'
import DefinitionNewPage from '@spa/pages/content-area/definition-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/metaobjects/new/blank/loading'
import Missing from '@/app/(admin)/not-found'
import { definitionFormContent } from '@/data/metaobjects'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/content/metaobjects/new/blank/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, copy] = await Promise.all([
        context.queryClient.ensureQueryData(definitionsQuery()),
        getCopy(definitionFormContent),
      ])
      return { title: copy.newTitle }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? definitionFormContent.newTitle }],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: DefinitionNewPage,
})
