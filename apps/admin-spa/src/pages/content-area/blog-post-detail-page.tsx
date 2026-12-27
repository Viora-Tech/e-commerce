import { blogPostQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ArticleForm from '@/components/blog/article-form'
import NotFoundPage from '../not-found-page'

/** One blog post: the Next page's ArticleForm, unchanged. */
export default function BlogPostDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/content/blog-posts/$id/' })
  const { data } = useSuspenseQuery(blogPostQuery(id))

  // Early returns
  if (!data.article) return <NotFoundPage />

  // Render logic
  return (
    <ArticleForm
      article={data.article}
      blogs={data.blogs}
      tags={data.tags}
      defaultAuthor={data.article.author}
      storefrontOrigin={data.origin}
    />
  )
}
