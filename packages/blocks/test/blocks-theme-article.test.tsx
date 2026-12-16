import { blocksStartPage } from '@commerce/core/theme'
import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ArticleLoader } from '../src/blog-posts-block'
import { createBlocksConfig } from '../src/puck-config'
import { renderBlock } from '../src/slots'
import type { BlocksArticleView, CardArticle } from '../src/types'

const post = (n: number): CardArticle => ({
  id: `a${n}`,
  href: `/blogs/guides/post-${n}`,
  title: `Post ${n}`,
  blogTitle: 'Guides',
  imageUrl: null,
  author: '',
  imageAlt: null,
  excerpt: '',
  publishedAt: '2026-12-01T00:00:00.000Z',
  dateLabel: '1 December 2026',
})

const view: BlocksArticleView = {
  title: 'Best mousepads 2026',
  author: 'Asha',
  blogHandle: 'guides',
  path: '/blogs/guides/post-1',
  url: 'https://shop.test/blogs/guides/post-1',
  publishedAt: '2026-12-01T00:00:00.000Z',
  dateLabel: '1 December 2026',
  readingTime: '3 min read',
  imageUrl: 'https://cdn.test/pad.webp',
  imageAlt: 'A glass pad',
  body: '<p>Glass pads are fast.</p>',
  schema: <script type="application/ld+json">{'{}'}</script>,
}

const loadArticles = vi.fn<ArticleLoader>(async () => [1, 2, 3, 4].map(post))
const components = createBlocksConfig(async () => [], { loadArticles })
  .components as unknown as Record<string, ComponentConfig>
const html = (item: unknown, metadata: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, { metadata }) as never)

describe('the Blocks blog post page', () => {
  const [main, more] = blocksStartPage('article').content

  it('draws the open post from its own blocks, with the structured data', () => {
    const out = html(main, { articleView: view })
    expect(out).toContain('>Best mousepads 2026</h1>')
    expect(out).toContain('1 December 2026')
    expect(out).toContain('By Asha')
    expect(out).toContain('A glass pad')
    expect(out).toContain('Glass pads are fast.')
    expect(out).toContain('Share on WhatsApp')
    expect(out).toContain('application/ld+json')
    expect(out).not.toContain('3 min read')
  })

  it('draws nothing to a shopper without a post', () => {
    expect(html(main)).toBe('')
  })

  it('More posts asks for the same blog and leaves the open post out', async () => {
    expect(more?.type).toBe('BlocksMorePosts')
    const grid = components.BlocksPostGrid
    const resolved = (await grid?.resolveData?.(
      { type: 'BlocksPostGrid', props: { id: 'g', limit: 2 } } as never,
      { metadata: { articleView: view } } as never,
    )) as { props: { resolved: CardArticle[] } }
    expect(loadArticles).toHaveBeenCalledWith({ blogHandle: 'guides', limit: 3 })
    expect(resolved.props.resolved.map((p) => p.id)).toEqual(['a2', 'a3'])
    const out = html({
      type: 'BlocksPostGrid',
      props: { ...grid?.defaultProps, ...resolved.props },
    })
    expect(out).toContain('/blogs/guides/post-2')
    expect(out).toContain('Post 3')
  })
})

describe('the Blocks 404 page', () => {
  it('is a heading, text, a button and a search box, then products', () => {
    const [main, best] = blocksStartPage('not_found').content
    const out = html(main)
    expect(out).toContain('Page not found')
    expect(out).toContain('Back to shop')
    expect(out).toContain('action="/search"')
    expect(best).toMatchObject({
      type: 'BlocksFeaturedProducts',
      props: { _name: 'Best sellers' },
    })
  })
})
