import { blogsQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import BlogsManager from '@/components/blog/blogs-manager'

/** Manage blogs: the Next page's BlogsManager, unchanged. */
export default function BlogsManagePage() {
  // Hooks
  const { data } = useSuspenseQuery(blogsQuery())

  // Render logic
  return <BlogsManager initial={data} />
}
