import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import KitPostProvider from '../src/components/blocks-kit/kit-post-provider'
import KitPostText, { type KitPostTextProps } from '../src/components/blocks-kit/kit-post-text'
import KitPosts from '../src/components/blocks-kit/kit-posts'
import { createBlocksConfig } from '../src/puck-config'
import type { CardArticle } from '../src/types'

const article = (title: string, tags: string[]): CardArticle => ({
  id: title,
  href: `/blogs/notes/${title}`,
  title,
  excerpt: 'What a mouse sensor actually does and who makes them.',
  author: 'A',
  publishedAt: '2026-01-01T00:00:00Z',
  dateLabel: '1 Jan 2026',
  imageUrl: null,
  imageAlt: null,
  blogTitle: 'Mouse Notes',
  tags,
})
const posts = [article('c', ['notes-03']), article('x', []), article('a', ['notes-01'])]

const resolve = async (props: object, loadArticles = vi.fn(async () => posts)) => {
  const config = createBlocksConfig(async () => [], { loadArticles })
  const block = (config.components as unknown as Record<string, ComponentConfig>).KitPosts
  const done = await block?.resolveData?.(
    { type: 'KitPosts', props: { id: 'p', limit: 2, ...props } } as never,
    {} as never,
  )
  return { loadArticles, resolved: done?.props?.resolved as { title: string; number: string }[] }
}

describe('Posts', () => {
  it('asks for a blog and tag, and puts a series in its own order', async () => {
    const { resolved, loadArticles } = await resolve({
      blog: 'notes',
      tag: 'series-mouse',
      order: 'number',
      numberTag: 'notes-',
    })
    expect(loadArticles).toHaveBeenCalledWith({
      blogHandle: 'notes',
      tag: 'series-mouse',
      limit: 12,
    })
    expect(resolved.map((p) => [p.title, p.number])).toEqual([
      ['a', '01'],
      ['c', '03'],
    ])
  })

  it('keeps the newest first otherwise', async () => {
    const { resolved } = await resolve({ order: 'newest' })
    expect(resolved.map((p) => p.title)).toEqual(['c', 'x'])
  })

  it('draws nothing on the live page without posts, and says so in the editor', () => {
    const props = { content: () => <i />, limit: 8, columns: 4, gap: 16 }
    expect(renderToStaticMarkup(<KitPosts {...props} resolved={[]} />)).toBe('')
    expect(renderToStaticMarkup(<KitPosts {...props} editing />)).toContain('Sample posts')
  })
})

describe('Post text', () => {
  const draw = (props: Partial<KitPostTextProps>) =>
    renderToStaticMarkup(
      <KitPostProvider post={{ ...article('The Sensor', []), number: '03' }}>
        <KitPostText shows="title" letters={0} words="" {...props} />
      </KitPostProvider>,
    )
  it('draws each piece of the post around it', () => {
    expect(draw({ shows: 'label' })).toContain('Mouse Notes - 03')
    expect(draw({ shows: 'label', words: 'Series' })).toContain('Series - 03')
    expect(draw({})).toContain('href="/blogs/notes/The Sensor"')
    expect(draw({ shows: 'excerpt', letters: 10 })).toContain('>What a ...<')
    expect(draw({ shows: 'more', words: 'Read' })).toContain('Read →')
  })
})
