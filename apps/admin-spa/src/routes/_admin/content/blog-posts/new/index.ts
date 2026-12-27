import { blogPostQuery } from '@spa/lib/content-queries'
import BlogPostNewPage from '@spa/pages/content-area/blog-post-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/blog-posts/new/loading'
import Missing from '@/app/(admin)/not-found'
import { articleFormContent } from '@/data/blog'

export const Route = createFileRoute('/_admin/content/blog-posts/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(blogPostQuery(null))),
  head: () => ({ meta: [{ title: articleFormContent.newTitle }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: BlogPostNewPage,
})
