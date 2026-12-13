import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BLOCKS_ICON_NAMES } from '../src/components/blocks-theme/blocks-icon-set'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'

type Item = { type: string; props: Record<string, unknown> }

const config = createBlocksConfig(vi.fn(async () => []))
const components = config.components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>
const editing = { isEditing: true }
const html = (item: Item, puck: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, puck) as never)
const leaf = (type: string, props: Record<string, unknown> = {}): Item => ({
  type,
  props: { ...components[type]?.defaultProps, id: `${type}-1`, ...props },
})

const picture = {
  url: 'https://cdn.test/a.jpg',
  alt: 'A desk',
  variants: {
    '640': { avif: 'https://cdn.test/a-w640.avif', webp: 'https://cdn.test/a-w640.webp' },
  },
}

describe('Blocks theme Image and Icon', () => {
  it('are blocks a group takes', () => {
    expect(BLOCKS_IN_GROUPS).toContain('BlocksImage')
    expect(BLOCKS_IN_GROUPS).toContain('BlocksIcon')
  })

  it('draws a picture with its widths, lazily by default', () => {
    const out = html(leaf('BlocksImage', { image: picture }))
    expect(out).toContain('data-slot="image"')
    expect(out).toContain('alt="A desk"')
    expect(out).toContain('a-w640.avif 640w')
    expect(out).toContain('loading="lazy"')
    expect(out).toContain('rounded-(--radius)')
  })

  it('loads the main picture first, in a shaped box, with a link and square corners', () => {
    const out = html(
      leaf('BlocksImage', {
        image: picture,
        priority: true,
        ratio: 'square',
        fit: 'contain',
        radius: 'none',
        href: '/collections/mice',
      }),
    )
    expect(out).toContain('href="/collections/mice"')
    expect(out).toContain('loading="eager"')
    expect(out).toContain('fetchPriority="high"')
    expect(out).toContain('aspect-square')
    expect(out).toContain('[&amp;_img]:object-contain')
    expect(out).not.toContain('rounded-(--radius)')
  })

  it('serves the phone picture below 48rem first', () => {
    const out = html(
      leaf('BlocksImage', {
        image: picture,
        phoneImage: { url: 'https://cdn.test/p.jpg', alt: '' },
      }),
    )
    expect(out.indexOf('https://cdn.test/p.jpg')).toBeLessThan(out.indexOf('a-w640.avif'))
    expect(out).toContain('media="(max-width: 47.99rem)"')
  })

  it('shows nothing without a picture, and a stand-in in the editor', () => {
    // The fill-width box stays (an empty div), the picture does not.
    expect(html(leaf('BlocksImage'))).not.toContain('data-slot="image"')
    expect(html(leaf('BlocksImage'), editing)).toContain('Choose a picture')
  })

  it('draws an icon in the text colour, decorative unless labelled', () => {
    const out = html(leaf('BlocksIcon'))
    expect(out).toContain('data-slot="icon"')
    expect(out).toContain('stroke="currentColor"')
    expect(out).toContain('aria-hidden="true"')
    expect(out).toContain('size-8')
    const labelled = html(leaf('BlocksIcon', { icon: 'shield', label: 'Secure', size: 'large' }))
    expect(labelled).toContain('aria-label="Secure"')
    expect(labelled).toContain('size-12')
    expect(html(leaf('BlocksIcon', { icon: 'nope' }))).toBe('')
  })

  it('keeps every icon on the 24 grid in currentColor', () => {
    expect(BLOCKS_ICON_NAMES.length).toBeGreaterThan(40)
    for (const name of BLOCKS_ICON_NAMES) {
      const out = html(leaf('BlocksIcon', { icon: name }))
      expect(out, name).toContain('currentColor')
    }
  })
})
