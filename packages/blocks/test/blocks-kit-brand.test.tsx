import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitBrandTile, { type KitBrandTileProps } from '../src/components/blocks-kit/kit-brand-tile'
import KitMarquee, { type KitMarqueeProps } from '../src/components/blocks-kit/kit-marquee'
import { wantedRate } from '../src/components/blocks-kit/marquee-follow'
import { createBlocksConfig } from '../src/puck-config'
import type { CardProduct } from '../src/types'

const blank = { collection: '', name: '', link: '', image: { url: '', alt: '' } }
const marquee = (props: Partial<KitMarqueeProps> = {}) =>
  renderToStaticMarkup(
    <KitMarquee
      content={() => <i />}
      speed={40}
      reverse={false}
      pauseOnHover
      gap={48}
      {...props}
    />,
  )

describe('Brand tile', () => {
  it('takes its name, picture and link from the brand, unless set', async () => {
    const product = { handle: 'x2', images: [{ url: '/x2.jpg', alt: 'X2' }] } as CardProduct
    const config = createBlocksConfig(async () => [product], {
      loadCollections: async () => [
        { handle: 'pulsar', title: 'Pulsar', imageUrl: null, productCount: 1 },
      ],
    })
    const tile = (config.components as unknown as Record<string, ComponentConfig>).KitBrandTile
    const props = { ...blank, id: 'a', collection: 'pulsar' }
    const done = await tile?.resolveData?.({ type: 'KitBrandTile', props } as never, {} as never)
    expect(done?.props?.resolved).toMatchObject({ title: 'Pulsar', picture: { url: '/x2.jpg' } })
    const found = done?.props as unknown as KitBrandTileProps
    const html = renderToStaticMarkup(<KitBrandTile {...found} />)
    expect(html).toContain('href="/collections/pulsar"')
    expect(html).toContain('/x2.jpg')
    expect(html).toContain('>Pulsar<')
    const named = renderToStaticMarkup(<KitBrandTile {...found} name="Own" link="/pages/own" />)
    expect(named).toContain('href="/pages/own"')
    expect(named).toContain('>Own<')
  })

  it('draws nothing on the live page without a picture', () => {
    expect(renderToStaticMarkup(<KitBrandTile {...blank} />)).toBe('')
    expect(renderToStaticMarkup(<KitBrandTile {...blank} editing />)).toContain('Choose a brand')
  })
})

describe('Marquee', () => {
  it('sets the gap its keyframes add, or it would stand still', () => {
    expect(marquee()).toContain('--gap:0rem')
  })

  it('fades and follows the page only when asked', () => {
    expect(marquee()).not.toMatch(/mask-image|data-away|<span hidden/)
    expect(marquee({ softEdges: true, followScroll: true })).toMatch(/mask-image.*<span hidden/)
  })

  it('speeds up with the scrolling, up to a limit, and turns round with it', () => {
    expect(wantedRate(0, 1)).toBe(1)
    expect(wantedRate(5, 1)).toBeCloseTo(7.5)
    expect(wantedRate(900, 1)).toBe(14)
    expect(wantedRate(-900, -1)).toBe(-14)
  })
})
