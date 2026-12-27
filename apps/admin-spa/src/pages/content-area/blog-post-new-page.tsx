import { blogPostQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ArticleForm from '@/components/blog/article-form'

/** New blog post: the Next page's ArticleForm, unchanged. */
export default function BlogPostNewPage() {
  // Hooks
  const { data } = useSuspenseQuery(blogPostQuery(null))

  // Render logic
  return (
    <ArticleForm
      article={null}
      blogs={data.blogs}
      tags={data.tags}
      defaultAuthor={data.defaults?.author ?? ''}
      storefrontOrigin={data.origin}
    />
  )
}
