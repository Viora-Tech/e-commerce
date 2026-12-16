import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitSocialPost, {
  type KitSocialPostProps,
} from '../src/components/blocks-kit/kit-social-post'
import BlocksSocialIcons from '../src/components/blocks-theme/blocks-social-icons'

const post: KitSocialPostProps = {
  network: 'instagram',
  image: { url: '/post.jpg', alt: '' },
  caption: 'They are here',
  link: 'https://www.instagram.com/p/abc/',
}
const draw = (props: Partial<KitSocialPostProps> = {}) =>
  renderToStaticMarkup(<KitSocialPost {...post} {...props} />)

describe('Social post', () => {
  it('opens the post in a new tab, with its picture, caption and network', () => {
    const html = draw()
    expect(html).toContain('href="https://www.instagram.com/p/abc/"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('/post.jpg')
    expect(html).toContain('>They are here<')
    expect(html).toContain('>Instagram<')
  })

  it('is no link without a safe address, and nothing on the live page without a picture', () => {
    expect(draw({ link: '' })).not.toContain('<a')
    expect(draw({ link: 'javascript:alert(1)' })).not.toContain('<a')
    expect(draw({ image: null })).toBe('')
    expect(draw({ image: null, editing: true })).toContain('social-post')
  })
})

describe('Social icons', () => {
  const links = [{ platform: 'youtube' as const, url: 'https://youtube.com/@x' }]

  it('draws round buttons only when asked to', () => {
    const plain = renderToStaticMarkup(<BlocksSocialIcons links={links} />)
    expect(plain).not.toContain('size-10')
    expect(plain).toContain('class="m-0 flex list-none flex-wrap items-center gap-3 p-0"')
    expect(renderToStaticMarkup(<BlocksSocialIcons links={links} circles />)).toContain('size-10')
  })
})
