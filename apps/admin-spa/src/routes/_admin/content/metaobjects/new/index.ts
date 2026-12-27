import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/metaobjects/new/loading'
import Missing from '@/app/(admin)/not-found'
import NewContentType from '@/components/metaobjects/new-content-type'
import { newContentTypeContent } from '@/data/metaobjects'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/content/metaobjects/new/')({
  loader: async () => ({ title: (await getCopy(newContentTypeContent)).title }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? newContentTypeContent.title }],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: NewContentType,
})
