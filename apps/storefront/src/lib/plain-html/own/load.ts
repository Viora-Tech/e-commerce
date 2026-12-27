import 'server-only'
import { getBlogByHandle, listVisibleArticles, toCardArticle } from '@commerce/core'
import { BLOG_PER_PAGE, blogContent as copy } from '@/data/blog'
import { breadcrumbList, marketCanonical } from '../../seo'
import { inStore } from '../../store-context'
import type { PlainBlog } from './blog'

/**
 * A blog page's data, as `app/-s/[storeId]/blogs/[blog]/page.tsx` reads it; `skip` when the page
 * is React's (another template view) or a 404.
 */
export async function loadPlainBlog(
  storeId: string,
  handle: string,
  search: URLSearchParams,
  origin: string,
): Promise<
  | {
      blog: PlainBlog
      suffix: string | null
      seo: { title: string; description: string | undefined; canonical: string; jsonLd: unknown }
    }
  | { skip: string }
> {
  if (search.has('view')) return { skip: 'blog-view' }
  const page = Math.max(1, Number.parseInt(search.get('page') ?? '1', 10) || 1)
  const tag = search.get('tag')?.trim() || undefined
  const data = await inStore(storeId, async (tx) => {
    const found = await getBlogByHandle(tx, handle)
    if (!found) return null
    const posts = await listVisibleArticles(tx, found.id, { tag, page, perPage: BLOG_PER_PAGE })
    return { blog: found, posts }
  })
  if (!data) return { skip: 'not-found' }
  const { blog, posts } = data
  const cards = posts.rows.map(toCardArticle)
  const pages = Math.max(1, Math.ceil(posts.total / BLOG_PER_PAGE))
  const path = `/blogs/${blog.handle}`
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Blog',
        name: blog.title,
        url: `${origin}${path}`,
        description: blog.seoDescription ?? undefined,
        blogPost: cards.map((c) => ({
          '@type': 'BlogPosting',
          headline: c.title,
          url: `${origin}${c.href}`,
          datePublished: c.publishedAt,
          image: c.imageUrl ?? undefined,
          author: c.author ? { '@type': 'Person', name: c.author } : undefined,
        })),
      },
      breadcrumbList(origin, [
        { name: copy.home, path: '/' },
        { name: blog.title, path },
      ]),
    ],
  }
  return {
    blog: {
      title: blog.title,
      intro: blog.seoDescription || null,
      path,
      cards: cards.map((c) => ({
        href: c.href,
        title: c.title,
        excerpt: c.excerpt,
        author: c.author,
        publishedAt: c.publishedAt,
        dateLabel: c.dateLabel,
        imageUrl: c.imageUrl,
        ...(c.imageVariants ? { imageVariants: c.imageVariants as never } : {}),
        imageAlt: c.imageAlt,
      })),
      tags: posts.tags,
      tag,
      page,
      pages,
    },
    suffix: blog.templateSuffix ?? null,
    seo: {
      title: blog.seoTitle ?? blog.title,
      description: blog.seoDescription || undefined,
      canonical: await marketCanonical(path),
      jsonLd,
    },
  }
}
