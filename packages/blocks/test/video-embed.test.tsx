import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import VideoElement from '../src/components/custom/video-element'
import { videoEmbedUrl } from '../src/video-url'

const url = 'https://youtu.be/dQw4w9WgXcQ'
const poster = { url: 'https://cdn.x/a.webp', alt: '' }
const draw = (props: object) =>
  renderToStaticMarkup(<VideoElement url={url} poster={poster} title="" style={{}} {...props} />)

describe('embedded videos', () => {
  it('adds autoplay without sound and a loop to the player address', () => {
    expect(videoEmbedUrl(url)).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(videoEmbedUrl(url, { autoplay: true, loop: true })).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&loop=1&playlist=dQw4w9WgXcQ',
    )
    expect(videoEmbedUrl('https://vimeo.com/123', { autoplay: true })).toBe(
      'https://player.vimeo.com/video/123?dnt=1&autoplay=1&muted=1',
    )
  })

  it('sends the Show controls setting to the player', () => {
    expect(videoEmbedUrl(url, { controls: false })).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?controls=0',
    )
    expect(videoEmbedUrl('https://vimeo.com/123', { controls: true })).toBe(
      'https://player.vimeo.com/video/123?dnt=1&controls=1',
    )
    expect(videoEmbedUrl('https://vimeo.com/123')).toBe('https://player.vimeo.com/video/123?dnt=1')
  })

  it('keeps a video saved before covers as it was, and covers one picked since', () => {
    expect(draw({})).not.toContain('srcDoc')
    expect(draw({})).not.toContain('a.webp')
    expect(draw({ poster: { ...poster, cover: true } })).toContain('a.webp')
  })

  it('escapes the cover address inside the cover page', () => {
    const bad = { url: 'https://x/"><script>alert(1)</script>', alt: '', cover: true }
    expect(draw({ poster: bad })).not.toMatch(/&lt;script|<script/)
  })
})
