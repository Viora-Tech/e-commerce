/**
 * Our `MainBlog` section on a plain page: what `app/-s/[storeId]/blogs/[blog]/page.tsx` draws
 * (breadcrumbs, title, intro, tag pills, article cards, pagination). The JSON-LD goes in the page's
 * graph slot instead of inside the section.
 */
import { breadcrumbsContent, iconSvg } from '@commerce/blocks/plain-product'
import { blogContent as copy } from '@/data/blog'
import { esc } from '../main-product/html'
import { pictureHtml } from './picture'

export type PlainBlogCard = {
  href: string
  title: string
  excerpt: string
  author: string
  publishedAt: string
  dateLabel: string
  imageUrl: string | null
  imageVariants?: Record<string, { avif: string; webp: string }> | undefined
  imageAlt: string | null
}

export type PlainBlog = {
  title: string
  intro: string | null
  path: string
  cards: PlainBlogCard[]
  tags: string[]
  tag: string | undefined
  page: number
  pages: number
}

/** `Breadcrumbs` (packages/blocks/src/components/breadcrumbs.tsx). */
export function breadcrumbsHtml(items: { label: string; href?: string | undefined }[]): string {
  const trail = [{ label: breadcrumbsContent.home, href: '/' as string | undefined }, ...items]
  const li = trail
    .map((item, i) => {
      const last = i === trail.length - 1
      const sep = i > 0 ? '<span class="breadcrumbs__separator" aria-hidden="true"></span>' : ''
      const body =
        last || !item.href
          ? `<span class="breadcrumbs__current"${last ? ' aria-current="page"' : ''}>${esc(item.label)}</span>`
          : `<a href="${esc(item.href)}" class="breadcrumbs__link">${esc(item.label)}</a>`
      return `<li class="breadcrumbs__item">${sep}${body}</li>`
    })
    .join('')
  return `<nav class="breadcrumbs" aria-label="${esc(breadcrumbsContent.label)}"><ol class="breadcrumbs__list">${li}</ol></nav>`
}

function pageList(page: number, pages: number): (number | 'gap')[] {
  const shown = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages))
  const sorted = [...shown].sort((a, b) => a - b)
  return sorted.flatMap((n, i) => {
    const prev = sorted[i - 1]
    return prev !== undefined && n - prev > 1 ? (['gap', n] as const) : [n]
  })
}

/** `Pagination` (packages/blocks/src/components/pagination.tsx). */
export function paginationHtml(page: number, pages: number, hrefFor: (n: number) => string): string {
  if (pages <= 1) return ''
  const chevron = iconSvg('chevron-down', 16)
  const prev =
    page > 1
      ? `<a class="pagination__step" href="${esc(hrefFor(page - 1))}" rel="prev" aria-label="Previous page">${chevron}</a>`
      : ''
  const list = pageList(page, pages)
    .map((n) =>
      n === 'gap'
        ? '<li class="pagination__gap" aria-hidden="true">…</li>'
        : `<li><a class="pagination__page" href="${esc(hrefFor(n))}"${n === page ? ' aria-current="page"' : ''}>${n}</a></li>`,
    )
    .join('')
  const next =
    page < pages
      ? `<a class="pagination__step pagination__step--next" href="${esc(hrefFor(page + 1))}" rel="next" aria-label="Next page">${chevron}</a>`
      : ''
  return `<nav class="pagination" aria-label="${esc(`Page ${page} of ${pages}`)}">${prev}<ol class="pagination__pages">${list}</ol>${next}</nav>`
}

const PILL = 'rounded-[var(--radius-button)] border px-3 py-1.5 text-sm transition-colors'
const IDLE = 'border-line text-muted! hover:text-ink!'
const ACTIVE = 'border-ink! bg-ink! text-surface!'
const pill = (active: boolean) => `${PILL} ${active ? ACTIVE : IDLE}`

function tagFilterHtml(path: string, tags: string[], active: string | undefined): string {
  const link = (href: string, on: boolean, label: string) =>
    `<a class="${pill(on)}"${on ? ' aria-current="page"' : ''} href="${esc(href)}">${esc(label)}</a>`
  return `<nav aria-label="${esc(copy.filterLabel)}" class="flex flex-wrap gap-2">${link(path, !active, copy.allPosts)}${tags
    .map((t) => link(`${path}?tag=${encodeURIComponent(t)}`, active === t, t))
    .join('')}</nav>`
}

/** `ArticleCard` (packages/blocks/src/components/article-card.tsx), grid layout. */
function articleCardHtml(a: PlainBlogCard, lazy: boolean): string | null {
  let media = ''
  if (a.imageUrl) {
    const pic = pictureHtml(
      { url: a.imageUrl, variants: a.imageVariants ?? null },
      {
        alt: a.imageAlt ?? '',
        fill: true,
        sizes: '(min-width: 48rem) 50vw, 100vw',
        loading: lazy ? 'lazy' : 'eager',
        className: 'article-card__image',
      },
    )
    if (pic === null) return null
    media = pic
  }
  return `<article class="article-card" data-layout="grid"><a href="${esc(a.href)}" class="article-card__link"><div class="article-card__media">${media}</div><div class="article-card__body"><p class="article-card__meta text-caption"><time dateTime="${esc(a.publishedAt)}">${esc(a.dateLabel)}</time>${a.author ? `<span> · ${esc(a.author)}</span>` : ''}</p><h3 class="article-card__title">${esc(a.title)}</h3>${a.excerpt ? `<p class="article-card__excerpt">${esc(a.excerpt)}</p>` : ''}</div></a></article>`
}

function pageHref(path: string, tag: string | undefined, page: number): string {
  const qs = new URLSearchParams()
  if (tag) qs.set('tag', tag)
  if (page > 1) qs.set('page', String(page))
  const s = qs.toString()
  return s ? `${path}?${s}` : path
}

export function blogMainHtml(b: PlainBlog): string | null {
  const cards: string[] = []
  for (const [i, c] of b.cards.entries()) {
    const html = articleCardHtml(c, i > 2)
    if (html === null) return null
    cards.push(html)
  }
  const list =
    cards.length > 0
      ? `<div class="blog-posts__items" data-layout="grid">${cards.join('')}</div>`
      : `<p class="text-muted">${esc(b.tag ? copy.emptyTag(b.tag) : copy.empty)}</p>`
  return `<section class="blog-page page-width">${breadcrumbsHtml([{ label: b.title }])}<header class="blog-page__header"><h1 class="section-title">${esc(b.title)}</h1>${b.intro ? `<p class="blog-page__intro">${esc(b.intro)}</p>` : ''}${b.tags.length > 0 ? tagFilterHtml(b.path, b.tags, b.tag) : ''}</header>${list}${paginationHtml(b.page, b.pages, (n) => pageHref(b.path, b.tag, n))}</section>`
}
