import { blogsQuery } from '@spa/lib/content-queries'
import BlogsManagePage from '@spa/pages/content-area/blogs-manage-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/blog-posts/blogs/loading'
import Missing from '@/app/(admin)/not-found'
import { blogsManageContent } from '@/data/blog'

export const Route = createFileRoute('/_admin/content/blog-posts/blogs/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(blogsQuery())),
  head: () => ({ meta: [{ title: blogsManageContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: BlogsManagePage,
})
