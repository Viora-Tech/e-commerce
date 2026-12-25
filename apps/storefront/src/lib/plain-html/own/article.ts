/**
 * Our `MainArticle` section on a plain page: what `app/-s/[storeId]/blogs/[blog]/[article]/page.tsx`
 * draws (back link, meta line, title, byline, picture, the rich text body, tag pills, share links,
 * older/newer posts), its data and its head. The JSON-LD goes in the page's graph slot.
 *
 * Rust's copy is `apps/storefront-rs/src/pages/render/own/article.rs`; both write the same bytes.
 */
import { iconSvg } from '@commerce/blocks/plain-product'
import {
  articleExcerpt,
  formatArticleDate,
  getBlogByHandle,
  getVisibleArticle,
  readingMinutes,
} from '@commerce/core'
import { blogContent as copy } from '@/data/blog'
import { breadcrumbList, marketCanonical } from '../../seo'
import { inStore } from '../../store-context'
import { esc } from '../main-product/html'
import { pictureHtml } from './picture'
import { richTextBlockHtml } from './richtext'

type Neighbour = { title: string; handle: string } | null

export type PlainArticle = {
  blogTitle: string
  blogPath: string
  url: string
  title: string
  author: string
  tag: string | null
  tags: string[]
  publishedAt: string
  dateLabel: string
  readingTime: string
  imageUrl: string | null
  imageVariants: Record<string, { avif: string; webp: string }> | null
  imageAlt: string | null
  body: unknown
  previous: Neighbour
  next: Neighbour
}

const PILL = 'rounded-full border border-line px-3 py-1 text-ink hover:border-ink'
const ROW = 'flex flex-wrap items-center gap-2 text-sm'
const SHARE_ROW = 'flex flex-wrap items-center gap-2 border-t border-line pt-6 text-sm'
const NEAR = 'flex flex-col gap-1 text-sm text-ink hover:underline'
const NEAR_NEXT = 'flex flex-col gap-1 text-right text-sm text-ink hover:underline'
const NEAR_NAV = 'grid gap-4 sm:grid-cols-2'
// tw: text-muted text-caption

/** `ShareLinks`. */
function shareHtml(url: string, title: string): string {
  const u = encodeURIComponent(url)
  const t = encodeURIComponent(title)
  const targets = [
    { label: copy.share.x, short: 'X', href: `https://x.com/intent/post?url=${u}&text=${t}` },
    {
      label: copy.share.facebook,
      short: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    },
    { label: copy.share.whatsapp, short: 'WhatsApp', href: `https://wa.me/?text=${t}%20${u}` },
    { label: copy.share.email, short: 'Email', href: `mailto:?subject=${t}&body=${u}` },
  ]
  return `<div class="${SHARE_ROW}"><span class="text-muted">${esc(copy.share.label)}</span>${targets
    .map(
      (x) =>
        `<a href="${esc(x.href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(x.label)}" class="${PILL}">${esc(x.short)}</a>`,
    )
    .join('')}</div>`
}

/** `ArticleNeighbours`. */
function neighboursHtml(blogPath: string, previous: Neighbour, next: Neighbour): string {
  if (!previous && !next) return ''
  const prev = previous
    ? `<a href="${esc(`${blogPath}/${previous.handle}`)}" class="${NEAR}"><span class="text-caption text-muted">${esc(copy.olderPost)}</span><span class="text-ink">${esc(previous.title)}</span></a>`
    : '<span></span>'
  const after = next
    ? `<a href="${esc(`${blogPath}/${next.handle}`)}" class="${NEAR_NEXT}"><span class="text-caption text-muted">${esc(copy.newerPost)}</span><span class="text-ink">${esc(next.title)}</span></a>`
    : ''
  return `<nav class="${NEAR_NAV}" aria-label="${esc(copy.allPosts)}">${prev}${after}</nav>`
}

/** The section; null when the picture cannot be drawn plain. */
export function articleMainHtml(a: PlainArticle): string | null {
  let picture = ''
  if (a.imageUrl) {
    const pic = pictureHtml(
      { url: a.imageUrl, variants: a.imageVariants },
      {
        alt: a.imageAlt ?? '',
        fill: true,
        loading: 'eager',
        sizes: '(min-width: 64rem) 64rem, 100vw',
        className: 'article-page__image',
      },
    )
    if (pic === null) return null
    picture = pic
  }
  const tags =
    a.tags.length > 0
      ? `<p class="${ROW}"><span class="text-muted">${esc(copy.tagged)}</span>${a.tags
          .map(
            (tag) =>
              `<a href="${esc(`${a.blogPath}?tag=${encodeURIComponent(tag)}`)}" class="${PILL}">${esc(tag)}</a>`,
          )
          .join('')}</p>`
      : ''
  const meta = `<p class="article-page__meta">${a.tag ? `<span class="article-page__tag">${esc(a.tag)}</span>` : ''}<time dateTime="${esc(a.publishedAt)}">${esc(a.dateLabel)}</time><span aria-hidden="true">·</span><span>${esc(a.readingTime)}</span></p>`
  const byline = a.author ? `<p class="article-page__byline">${esc(copy.by(a.author))}</p>` : ''
  return `<div class="page-width"><article class="article-page"><a href="${esc(a.blogPath)}" class="article-page__back">${iconSvg('arrow-right', 14)}${esc(copy.backTo(a.blogTitle))}</a><header class="article-page__header">${meta}<h1 class="section-title">${esc(a.title)}</h1>${byline}</header>${picture}${a.body ? richTextBlockHtml(a.body, 'rte text-ink') : ''}${tags}${shareHtml(a.url, a.title)}${neighboursHtml(a.blogPath, a.previous, a.next)}</article></div>`
}

/** `article:*` Open Graph tags, as Next writes `openGraph` for `type: 'article'`. */
function articleHead(publishedAt: string, author: string, tags: string[]): string {
  const m = (p: string, v: string) => `<meta property="${p}" content="${esc(v)}">`
  return [
    m('article:published_time', publishedAt),
    author ? m('article:author', author) : '',
    ...tags.map((t) => m('article:tag', t)),
  ].join('')
}

/**
 * An article page's data, as the React route reads it; `skip` when the page is React's (another
 * template view) or a 404.
 */
export async function loadPlainArticle(
  storeId: string,
  blogHandle: string,
  handle: string,
  search: URLSearchParams,
  origin: string,
): Promise<
  | {
      article: PlainArticle
      suffix: string | null
      seo: {
        title: string
        description: string | undefined
        canonical: string
        jsonLd: unknown
        extraHead: string
        images: { url: string; alt: string }[] | undefined
      }
    }
  | { skip: string }
> {
  if (search.has('view')) return { skip: 'article-view' }
  const found = await inStore(storeId, async (tx) => {
    const blog = await getBlogByHandle(tx, blogHandle)
    if (!blog) return null
    const post = await getVisibleArticle(tx, blog.id, handle)
    return post ? { blog, post } : null
  })
  if (!found) return { skip: 'not-found' }
  const { blog, post } = found
  const blogPath = `/blogs/${blog.handle}`
  const path = `${blogPath}/${post.handle}`
  const url = `${origin}${path}`
  const published = post.publishedAt ?? new Date()
  const publishedAt = published.toISOString()
  const description = articleExcerpt(post.excerpt, post.body)
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BlogPosting',
        headline: post.title,
        description,
        url,
        mainEntityOfPage: url,
        datePublished: publishedAt,
        dateModified: post.updatedAt.toISOString(),
        image: post.imageUrl ?? undefined,
        author: post.author ? { '@type': 'Person', name: post.author } : undefined,
        keywords: post.tags.length ? post.tags.join(', ') : undefined,
        isPartOf: { '@type': 'Blog', name: blog.title, url: `${origin}${blogPath}` },
      },
      breadcrumbList(origin, [
        { name: copy.home, path: '/' },
        { name: blog.title, path: blogPath },
        { name: post.title, path },
      ]),
    ],
  }
  return {
    article: {
      blogTitle: blog.title,
      blogPath,
      url,
      title: post.title,
      author: post.author,
      tag: post.tags[0] ?? null,
      tags: post.tags,
      publishedAt,
      dateLabel: formatArticleDate(published, post.timeZone),
      readingTime: copy.readingTime(readingMinutes(post.body)),
      imageUrl: post.imageUrl,
      imageVariants: (post.imageVariants as PlainArticle['imageVariants']) ?? null,
      imageAlt: post.imageAlt,
      body: post.body,
      previous: post.previous,
      next: post.next,
    },
    suffix: post.templateSuffix ?? null,
    seo: {
      title: post.seoTitle ?? post.title,
      description: (post.seoDescription ?? description) || undefined,
      canonical: await marketCanonical(path),
      jsonLd,
      extraHead: articleHead(publishedAt, post.author, post.tags),
      images: post.imageUrl ? [{ url: post.imageUrl, alt: post.imageAlt ?? post.title }] : undefined,
    },
  }
}
