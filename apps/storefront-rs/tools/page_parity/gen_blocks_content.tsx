/**
 * Exact-HTML cases for the Blocks theme's content page blocks (Rust `blocks/content.rs`): each
 * case is a stored block (a whole section of the "Waimers native v2" templates, or one block),
 * the data the page hands it (`pageView`, `blogView`, `articleView`, and the `resolved` props of
 * `KitSeries` / `KitPhotoWord`), and React's `renderToString` of `renderBlock` over the real
 * `createBlocksConfig` components.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits in packages/blocks
 * (imports pointed at `./src/`), with that package's node_modules installed:
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-content.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-content.tsx <out.json> <templates dir>
 *
 * `<templates dir>` holds `article..json`, `article.notes.json`, `blog..json`, `page..json` and
 * `not_found..json` (the theme's `theme_template.sections`, read-only from the local database).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out, dir] = process.argv.slice(2)
if (!out || !dir) throw new Error('usage: gen_blocks_content.tsx <out.json> <templates dir>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

type Meta = Record<string, unknown> & {
  page?: unknown
  blog?: Record<string, unknown> & { schema?: string }
  article?: Record<string, unknown> & { schema?: string }
  series?: Record<string, unknown[]>
  photoWord?: Record<string, unknown[]>
}

const ld = (json: string | undefined) =>
  json
    ? createElement('script', { type: 'application/ld+json', dangerouslySetInnerHTML: { __html: json } })
    : undefined

/** Puts each block's resolved data in its props, as `resolveAllData` does. */
function withResolved(item: Record<string, unknown>, meta: Meta): Record<string, unknown> {
  const props = { ...(item.props as Record<string, unknown>) }
  const id = String(props.id ?? '')
  if (item.type === 'KitSeries') props.resolved = meta.series?.[id] ?? []
  if (item.type === 'KitPhotoWord') props.resolved = meta.photoWord?.[id] ?? []
  for (const [k, v] of Object.entries(props))
    if (Array.isArray(v) && v.every((c) => c && typeof c === 'object' && 'type' in c && 'props' in c))
      props[k] = v.map((c) => withResolved(c as Record<string, unknown>, meta))
  return { ...item, props }
}

function draw(item: Record<string, unknown>, meta: Meta): string {
  const metadata = {
    pageView: meta.page,
    blogView: meta.blog ? { ...meta.blog, schema: ld(meta.blog.schema) } : undefined,
    articleView: meta.article ? { ...meta.article, schema: ld(meta.article.schema) } : undefined,
  }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  return renderToString(renderBlock(withResolved(item, meta) as never, components, puck) as never)
}

const tpl = (name: string) =>
  (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { content: Record<string, unknown>[] }).content

const variants = { '320': { avif: '/m/a-320.avif', webp: '/m/a-320.webp' }, '640': { avif: '/m/a-640.avif', webp: '/m/a-640.webp' } }
const lexical = {
  root: {
    type: 'root',
    children: [
      { type: 'paragraph', children: [{ type: 'text', text: 'First line & more <words>.', format: 0 }] },
      { type: 'heading', tag: 'h2', children: [{ type: 'text', text: 'A heading', format: 0 }] },
      { type: 'paragraph', children: [{ type: 'text', text: 'Bold bit', format: 1 }] },
    ],
  },
}
const post = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `p${n}`,
  href: `/blogs/notes/post-${n}`,
  title: `Post number ${n} "quoted"`,
  excerpt: n % 2 ? `Excerpt of post ${n}.` : '',
  author: n % 3 ? 'Asha' : '',
  publishedAt: `2026-12-0${n}T10:00:00.000Z`,
  dateLabel: `${n} Dec 2026`,
  imageUrl: n % 2 ? `/m/post-${n}.jpg` : null,
  ...(n === 1 ? { imageVariants: variants } : {}),
  imageAlt: n === 1 ? 'Alt one' : null,
  ...extra,
})
const schema = '{"@context":"https://schema.org","@graph":[{"@type":"Blog","name":"Notes \\u003c"}]}'
const blog = (extra: Record<string, unknown> = {}) => ({
  title: 'Notes',
  intro: 'What we learn while testing gear.',
  path: '/blogs/notes',
  posts: [1, 2, 3, 4, 5].map((n) => post(n)),
  tags: ['mice', 'pads & glass', 'series-mouse'],
  tag: null,
  page: 1,
  pages: 3,
  schema,
  ...extra,
})
const article = (extra: Record<string, unknown> = {}) => ({
  title: 'Picking a mouse: weight & grip',
  author: 'Asha',
  blogHandle: 'notes',
  path: '/blogs/notes/picking-a-mouse',
  url: 'https://waimers.example/blogs/notes/picking-a-mouse',
  publishedAt: '2026-12-03T10:00:00.000Z',
  dateLabel: '3 Dec 2026',
  readingTime: '4 min read',
  imageUrl: '/m/hero.jpg',
  imageVariants: variants,
  imageAlt: 'A mouse',
  body: lexical,
  schema: '{"@context":"https://schema.org","@graph":[{"@type":"BlogPosting","headline":"Picking"}]}',
  blogTitle: 'Notes',
  blogPath: '/blogs/notes',
  tags: ['mice', 'notes-03', 'series-mouse'],
  previous: { href: '/blogs/notes/older', title: 'Older one' },
  next: { href: '/blogs/notes/newer', title: 'Newer one' },
  ...extra,
})
const shown = (n: number, num: string) => ({
  href: `/blogs/notes/s${n}`,
  title: `Series post ${n}`,
  excerpt: n === 2 ? 'A rather long excerpt that goes on and on so that the letters limit cuts it somewhere in the middle of a word.' : `Short ${n}`,
  blogTitle: 'Notes',
  dateLabel: '1 Dec 2026',
  number: num,
})
const product = (n: number, pictured = true) => ({
  handle: `p-${n}`,
  title: `Product ${n} & co`,
  images: pictured ? [{ url: `/m/p${n}.jpg`, alt: null, ...(n === 1 ? { variants, width: 900 } : {}) }] : [],
})

const articleTpl = tpl('article..json')
const notesTpl = tpl('article.notes.json')
const blogTpl = tpl('blog..json')
const pageTpl = tpl('page..json')
const notFoundTpl = tpl('not_found..json')
const seriesId = (() => {
  const s = JSON.stringify(notesTpl)
  return /"type":\s*"KitSeries",\s*"props":\s*\{[^}]*?"id":\s*"([^"]+)"/.exec(s)?.[1] ?? 'x'
})()
const photoId = (() => {
  const s = JSON.stringify(notFoundTpl)
  return /"type":\s*"KitPhotoWord",\s*"props":\s*\{[^}]*?"id":\s*"([^"]+)"/.exec(s)?.[1] ?? 'x'
})()

const one = (type: string, props: Record<string, unknown>) => ({ type, props: { id: `${type}-t`, ...props } })

const cases: { name: string; item: Record<string, unknown>; meta: Meta }[] = []
const add = (name: string, item: Record<string, unknown>, meta: Meta) => cases.push({ name, item, meta })

articleTpl.forEach((s, i) => add(`article-${i}`, s, { article: article() }))
add('article-plain', articleTpl[0] as never, {
  article: article({ author: null, imageUrl: null, tags: [], previous: null, next: null, body: '' }),
})
add('article-only-older', articleTpl[0] as never, { article: article({ next: null, imageVariants: undefined }) })
add('article-only-newer', articleTpl[0] as never, { article: article({ previous: null, body: 'Plain words\nSecond line' }) })
add('article-none', articleTpl[0] as never, {})
notesTpl.forEach((s, i) =>
  add(`notes-${i}`, s, {
    article: article({ path: '/blogs/notes/s2' }),
    series: { [seriesId]: [shown(1, '01'), shown(2, '02'), shown(3, '03'), shown(4, '')] },
  }),
)
add('notes-series-one', notesTpl[1] as never, { article: article(), series: { [seriesId]: [shown(1, '01')] } })
add('notes-series-first', notesTpl[1] as never, {
  article: article({ path: '/blogs/notes/s1' }),
  series: { [seriesId]: [shown(1, '01'), shown(2, '02')] },
})
add('notes-series-elsewhere', notesTpl[1] as never, {
  article: article({ path: '/blogs/notes/zzz' }),
  series: { [seriesId]: [shown(1, ''), shown(2, '')] },
})
for (const [k, v] of [
  ['meta-plain', { look: 'plain', showDate: true, showAuthor: true, showReadingTime: true }],
  ['meta-tag-only', { look: 'tag', showDate: false, showAuthor: false, showReadingTime: false }],
  ['meta-nothing', { showDate: false, showAuthor: false, showReadingTime: false }],
] as const)
  add(k, one('BlocksArticleMeta', v), { article: article() })
for (const size of ['small', 'medium', 'large'])
  add(`title-${size}`, one('BlocksArticleTitle', { size }), { article: article() })
add('title-default', one('BlocksArticleTitle', {}), { article: article() })
for (const ratio of ['wide', 'square', 'natural'])
  add(`image-${ratio}`, one('BlocksArticleImage', { ratio }), { article: article() })
add('image-none', one('BlocksArticleImage', {}), { article: article({ imageUrl: null }) })
add('share-icons', one('BlocksArticleShare', { look: 'icons' }), { article: article() })
add('share-no-label', one('BlocksArticleShare', { shareLabel: '' }), { article: article() })
add('share-pills', one('BlocksArticleShare', { look: 'pills', padding: { top: 8, bottom: 0, left: 0, right: 0 } }), { article: article() })
add('body-padded', one('BlocksArticleBody', { width: 'fit', alignment: 'center' }), { article: article() })
add('main-normal', one('BlocksMainArticle', { measure: 'normal', content: [one('BlocksArticleTitle', {})] }), { article: article() })

blogTpl.forEach((s, i) => add(`blog-${i}`, s, { blog: blog() }))
add('blog-tag', blogTpl[0] as never, { blog: blog({ tag: 'pads & glass', page: 2, pages: 2, intro: '' }) })
add('blog-empty', blogTpl[0] as never, { blog: blog({ posts: [], tags: [], pages: 1, schema: undefined }) })
add('blog-empty-tag', blogTpl[0] as never, { blog: blog({ posts: [], tag: 'mice', pages: 1 }) })
add('blog-many', blogTpl[0] as never, { blog: blog({ posts: [1, 2, 3, 4, 5, 6, 7].map((n) => post(n % 5 + 1, { id: `q${n}` })), page: 5, pages: 9 }) })

pageTpl.forEach((s, i) => add(`page-${i}`, s, { page: { title: 'About us', body: lexical } }))
add('page-plain-body', pageTpl[0] as never, { page: { title: 'Shipping & returns', body: 'One line\nTwo lines' } })
add('page-no-body', pageTpl[0] as never, { page: { title: 'Empty', body: null } })
add('page-left', one('KitPageTitle', { alignment: 'left' }), { page: { title: 'Left <b>', body: null } })

notFoundTpl.forEach((s, i) =>
  add(`404-${i}`, s, { photoWord: { [photoId]: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => product(n, n !== 3)) } }),
)
add('404-plain', notFoundTpl[0] as never, { photoWord: { [photoId]: [product(1, false)] } })
add('404-few', one('KitPhotoWord', { word: '50' }), { photoWord: { 'KitPhotoWord-t': [product(1), product(2)] } })

writeFileSync(out, JSON.stringify(cases.map((c) => ({ ...c, html: draw(c.item, c.meta) })), null, 1))
console.log(`${cases.length} cases`)
