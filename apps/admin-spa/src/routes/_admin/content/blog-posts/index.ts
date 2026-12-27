import { blogListQuery } from '@spa/lib/content-queries'
import BlogPostsListPage from '@spa/pages/content-area/blog-posts-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/blog-posts/loading'
import Missing from '@/app/(admin)/not-found'
import { blogListContent } from '@/data/blog'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/content/blog-posts/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(blogListQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: blogListContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: BlogPostsListPage,
})
