/** SOURCE OF TRUTH: video link info tests — WHAT: title, picture and length read from YouTube and Vimeo / WHY: a failed lookup must never block saving the link */
import { describe, expect, it, vi } from 'vitest'
import { VideoLinkSchema, videoLinkInfo } from './video-link'

const answer = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('videoLinkInfo', () => {
  it('reads the title, picture and length', async () => {
    const ask = answer({ title: ' First look ', thumbnail_url: 'https://i.x/a.jpg', duration: 102 })
    expect(await videoLinkInfo({ provider: 'vimeo', id: '123' }, ask)).toEqual({
      title: 'First look',
      thumbnail: 'https://i.x/a.jpg',
      seconds: 102,
    })
  })

  it('is null for a video that is not there, or no answer', async () => {
    const link = { provider: 'youtube', id: 'dQw4w9WgXcQ' } as const
    expect(await videoLinkInfo(link, answer({}, 404))).toBeNull()
    const down = vi.fn(async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    expect(await videoLinkInfo(link, down)).toBeNull()
  })

  it('takes only a real video id', () => {
    expect(VideoLinkSchema.safeParse({ provider: 'youtube', id: '../../x' }).success).toBe(false)
    expect(VideoLinkSchema.safeParse({ provider: 'vimeo', id: '12&a=b' }).success).toBe(false)
  })
})
