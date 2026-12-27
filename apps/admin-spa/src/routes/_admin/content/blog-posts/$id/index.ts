import { blogPostQuery } from '@spa/lib/content-queries'
import BlogPostDetailPage from '@spa/pages/content-area/blog-post-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/blog-posts/[id]/loading'
import Missing from '@/app/(admin)/not-found'
import { articleFormContent } from '@/data/blog'

export const Route = createFileRoute('/_admin/content/blog-posts/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(blogPostQuery(params.id))
      if (!data.article) throw notFound()
    }),
  head: () => ({ meta: [{ title: articleFormContent.editTitle }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: BlogPostDetailPage,
})
