import { blogListQuery } from '@spa/lib/content-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import BlogPostsPage from '@/app/(admin)/content/blog-posts/blog-posts-page'

/** Blog posts: the Next page's client component, unchanged, fed by the loader's first read. */
export default function BlogPostsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(blogListQuery(search))

  // Render logic
  return <BlogPostsPage initial={data.initial} storefrontOrigin={data.origin} />
}
