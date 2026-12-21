import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { renderBlock } from '../src/slots'

type Def = { defaultProps: Record<string, unknown> }
type Block = { type: string; props: Record<string, unknown> }

const config = createBlocksConfig(async () => [])
const components = config.components as unknown as Record<string, Def>
const node = (type: string, props: Record<string, unknown> = {}): Block => ({
  type,
  props: { ...components[type]?.defaultProps, id: `${type}-1`, ...props },
})
const draw = (block: Block) =>
  renderToStaticMarkup(renderBlock(block as never, config.components as never, {}) as never)

const film = (props: Record<string, unknown> = {}) =>
  node('BlocksSlide', {
    look: 'film',
    video: 'https://cdn.test/a.mp4',
    mobileVideo: '/uploads/a.small.mp4',
    image: { url: 'https://cdn.test/a.jpg', alt: '' },
    content: [node('KitSlideNumber'), node('BlocksHeading', { text: 'Hello' })],
    ...props,
  })

describe('a film slide', () => {
  it('holds the clip, a smaller one for phones and its blocks, and loads nothing by itself', () => {
    const html = draw(film())
    expect(html).toContain('src="https://cdn.test/a.mp4"')
    expect(html).toContain('src="/uploads/a.small.mp4"')
    expect(html).toContain('preload="none"')
    expect(html).toContain('Hello')
    expect(html).not.toContain('poster=')
    expect(draw(film({ showPoster: true }))).toContain('poster="https://cdn.test/a.jpg"')
  })

  it('shows its picture when it has no clip, and takes no script links', () => {
    expect(draw(film({ video: '', mobileVideo: '' }))).toMatch(
      /<img [^>]*src="https:\/\/cdn\.test\/a\.jpg"/,
    )
    expect(draw(film({ video: 'javascript:alert(1)' }))).not.toContain('javascript:')
  })

  it('gives the page its heading only when asked', () => {
    expect(draw(film())).not.toContain('<h1')
    expect(draw(film({ hiddenTitle: 'Waimers' }))).toContain('<h1 class="sr-only">Waimers</h1>')
  })
})

describe('saved themes', () => {
  it('draw a slide, a carousel and a group as before the film look', () => {
    const { look: _look, ...slide } = node('BlocksSlide', { content: [] }).props
    const html = draw({ type: 'BlocksSlide', props: slide })
    expect(html).toBe(draw(node('BlocksSlide', { content: [] })))
    expect(html).not.toContain('--film-shade')
    expect(draw(node('KitCarousel', { content: [film()] }))).not.toContain('--film-above')
    expect(draw(node('BlocksGroup'))).not.toMatch(/backdrop-blur|shrink-0/)
  })
})

describe('a film carousel', () => {
  it('fills the screen and offers the Scroll button', () => {
    const html = draw(
      node('KitCarousel', {
        controls: 'film',
        screen: true,
        scrollCue: 'Scroll',
        content: [film()],
      }),
    )
    expect(html).toContain('--film-above')
    expect(html).toContain('Scroll')
  })

  it('keeps the arrows at the sides unless they are put in the corner', () => {
    const at = (props: Record<string, unknown>) =>
      draw(node('KitCarousel', { controls: 'film', screen: true, content: [film()], ...props }))
    expect(at({})).not.toContain('data-film-corner=""')
    expect(at({ corner: true })).toContain('data-film-corner=""')
    // Only a full picture has a corner look.
    expect(at({ corner: true, controls: 'over' })).not.toContain('data-film-corner=""')
  })
})

describe('a film that shows whole and plays to its end', () => {
  it('plays once, with nothing over it', () => {
    const html = draw(film({ whole: true, toEnd: true }))
    expect(html).toContain('data-to-end=""')
    expect(html).not.toContain('loop=""')
    expect(html).toContain('object-contain')
    expect(draw(film())).toContain('loop=""')
  })

  it('leaves its picture out of the page when that comes with the slide', () => {
    expect(draw(film({ showPoster: true, posterLater: true }))).not.toContain('poster=')
  })
})
