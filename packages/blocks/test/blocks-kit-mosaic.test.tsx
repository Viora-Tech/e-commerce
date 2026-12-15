import type { ComponentConfig } from '@puckeditor/core'
import type { CSSProperties } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MOSAIC } from '../src/components/blocks-kit/kit-mosaic-styles'
import KitTile from '../src/components/blocks-kit/kit-tile'
import BlocksGroup from '../src/components/blocks-theme/blocks-group'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'
import type { CardProduct } from '../src/types'

type Components = Record<string, ComponentConfig | undefined>
const slot = (html: string) => (p?: { className?: string; style?: CSSProperties }) => (
  // biome-ignore lint/security/noDangerouslySetInnerHtml: fixed test markup
  <div className={p?.className} style={p?.style} dangerouslySetInnerHTML={{ __html: html }} />
)
const tile = {
  content: slot('<h3>MICE</h3>'),
  size: 'tall' as const,
  collection: 'mice',
  link: '',
  image: { url: '', alt: '' },
  video: '',
  mobileVideo: '',
  fit: 'cover' as const,
  shade: 'dark' as const,
  bigTitle: true,
  onHover: false,
}
const draw = (props = {}) => renderToStaticMarkup(<KitTile id="t" {...tile} {...props} />)

const resolve = async (
  props: Record<string, unknown>,
  collectionImage: string | null,
  products: unknown[],
) => {
  const components = createBlocksConfig(async () => products as CardProduct[], {
    loadCollections: async () => [
      { handle: 'mice', title: 'Mice', imageUrl: collectionImage, productCount: 1 },
    ],
  }).components as unknown as Components
  const answer = await components.KitTile?.resolveData?.(
    { type: 'KitTile', props: { id: 't', ...tile, ...props } } as never,
    {} as never,
  )
  return (answer?.props as { resolved?: { url: string } | null } | undefined)?.resolved
}

describe('Mosaic', () => {
  it('holds only Tiles, and a Tile only goes inside it', () => {
    const components = createBlocksConfig(async () => []).components as unknown as Components
    const fields = components.KitMosaic?.fields as Record<string, { allow?: string[] }>
    expect(fields.content?.allow).toEqual(['KitTile'])
    expect(BLOCKS_IN_GROUPS).toContain('KitMosaic')
    expect(BLOCKS_IN_GROUPS).not.toContain('KitTile')
  })

  it('links a tile to its collection unless it has its own link', () => {
    expect(draw()).toMatch(/^<a data-block-id="t" href="\/collections\/mice"/)
    expect(draw({ link: '/products/x' })).toContain('href="/products/x"')
    expect(draw({ link: '', collection: '' })).toMatch(/^<div/)
    expect(draw({ link: 'javascript:alert(1)', collection: '' })).not.toContain('javascript')
  })

  it('takes the size, the shade and the hover words from its settings', () => {
    expect(draw()).toContain(MOSAIC.size.tall)
    expect(draw()).toContain('--foreground:#ffffff')
    expect(draw({ shade: 'light' })).not.toContain('--foreground:')
    expect(draw()).not.toContain('opacity-0')
    expect(draw({ onHover: true })).toContain('opacity-0')
  })

  it('uses the picture chosen, then the collection, then its first pictured product', async () => {
    const products = [{ images: [] }, { images: [{ url: '/p.jpg', alt: 'P' }] }]
    expect(await resolve({ image: { url: '/own.jpg' } }, '/c.jpg', products)).toBeNull()
    expect((await resolve({}, '/c.jpg', products))?.url).toBe('/c.jpg')
    expect((await resolve({}, null, products))?.url).toBe('/p.jpg')
    expect(await resolve({}, null, [])).toBeNull()
  })
})

describe('a group with its own space inside on a phone', () => {
  it('changes nothing until it is set', () => {
    const plain = renderToStaticMarkup(<BlocksGroup content={slot('')} padding={40} />)
    expect(plain).not.toContain('bk-phone-pad')
    const set = renderToStaticMarkup(
      <BlocksGroup content={slot('')} padding={40} phonePadding={16} />,
    )
    expect(set).toContain('--bk-phone-pad:1rem')
    expect(set).toContain('padding-top:2.5rem')
    expect(set).toContain('max-md:pl-(--bk-phone-pad)!')
  })

  it('leaves a side with no space alone, and sets the gap apart from it', () => {
    const html = renderToStaticMarkup(
      <BlocksGroup content={slot('')} padding={{ top: 80 }} phonePadding={64} phoneGap={32} />,
    )
    expect(html).toContain('max-md:pt-(--bk-phone-pad)!')
    expect(html).not.toContain('max-md:pl-')
    expect(html).toContain('--bk-phone-gap:2rem')
  })
})
