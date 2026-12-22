/** SOURCE OF TRUTH: smaller video copy rules — which videos skip the encode, the queue options */
import { describe, expect, it } from 'vitest'
import {
  BACKFILL_PRIORITY,
  COMPACT_VIDEO_JOB,
  compactPlan,
  compactVideoKey,
  copyShapeFor,
  enqueueCompactVideo,
  isVideoUrl,
  LANDSCAPE_COPY,
  POSTER_PORTRAIT_WIDTH,
  POSTER_WIDTH,
  posterWidthFor,
  SMALL_VIDEO_BYTES,
  videoPosterKey,
  videoSources,
  withCompactVideos,
  worthKeeping,
} from './compact-video'
import type { MediaProcessQueue } from './queue'

const MB = 1024 * 1024

function recordingQueue(failing = false) {
  const calls: Parameters<MediaProcessQueue['add']>[] = []
  const queue: MediaProcessQueue = {
    async add(...args) {
      calls.push(args)
      if (failing) throw new Error('redis down')
    },
  }
  return { queue, calls }
}

describe('compactPlan', () => {
  it('skips a video under the small size without looking further', () => {
    expect(compactPlan({ bytes: SMALL_VIDEO_BYTES - 1 })).toBe('small')
  })

  it('skips a lean video: low bitrate and no wider than the copy', () => {
    // 20 MB over 80 s is 2.1 Mbps.
    expect(compactPlan({ bytes: 20 * MB, durationSec: 80, width: 1920 })).toBe('lean')
  })

  it('encodes a heavy 1080p clip like the Waimers hero (34 MB, 20 s)', () => {
    expect(compactPlan({ bytes: 34 * MB, durationSec: 20, width: 1920 })).toBe('encode')
  })

  it('encodes a small frame at a bitrate only lean for 1080p (Waimers phone clip, 22 Dec)', () => {
    // 6.9 MB over 38 s is 1.46 Mbps on 1200x480: lean for 1080p, heavy for this frame.
    expect(compactPlan({ bytes: 6.9 * MB, durationSec: 38, width: 1200, height: 480 })).toBe(
      'encode',
    )
    expect(compactPlan({ bytes: 6.9 * MB, durationSec: 38, width: 1200 })).toBe('lean')
  })

  it('keeps a full-size 1080p video lean at the same bar', () => {
    expect(compactPlan({ bytes: 20 * MB, durationSec: 80, width: 1920, height: 1080 })).toBe('lean')
  })

  it('encodes a low-bitrate video wider than 1080p: the copy is scaled down', () => {
    expect(compactPlan({ bytes: 20 * MB, durationSec: 80, width: 3840 })).toBe('encode')
  })

  it('encodes when ffprobe could not tell the duration or width', () => {
    expect(compactPlan({ bytes: 20 * MB, durationSec: null, width: 1920 })).toBe('encode')
    expect(compactPlan({ bytes: 20 * MB, durationSec: 80, width: null })).toBe('encode')
  })

  it('holds a portrait phone video to the phone settings', () => {
    // 6 MB over 10 s is 4.8 Mbps, and 1080 wide is wider than the 720 phone copy.
    expect(compactPlan({ bytes: 6 * MB, durationSec: 10, width: 1080, height: 1920 })).toBe(
      'encode',
    )
    // 2.1 Mbps is lean for a landscape video but not for a phone one.
    expect(compactPlan({ bytes: 20 * MB, durationSec: 80, width: 720, height: 1280 })).toBe(
      'encode',
    )
    expect(compactPlan({ bytes: 5 * MB, durationSec: 40, width: 720, height: 1280 })).toBe('lean')
  })
})

describe('copyShapeFor', () => {
  it('gives a portrait video the phone copy and anything else the usual one', () => {
    const portrait = copyShapeFor({ width: 1080, height: 1920 })
    expect(portrait).not.toBe(LANDSCAPE_COPY)
    expect(copyShapeFor({ width: 1920, height: 1080 })).toBe(LANDSCAPE_COPY)
    expect(copyShapeFor({ width: 1920, height: null })).toBe(LANDSCAPE_COPY)
    expect(portrait.maxWidth).toBeLessThanOrEqual(720)
    expect(portrait.maxrateKbps).toBeLessThanOrEqual(1200)
  })
})

describe('video addresses and keys', () => {
  it('recognises video files, query strings included', () => {
    expect(isVideoUrl('https://c.x/a.mp4')).toBe(true)
    expect(isVideoUrl('https://c.x/a.MOV?v=1')).toBe(true)
    expect(isVideoUrl('https://c.x/a.jpg')).toBe(false)
  })

  it('puts the copy beside the original', () => {
    expect(compactVideoKey('stores/x/media/abc-hero.mov')).toBe('stores/x/media/abc-hero.small.mp4')
  })

  it('keeps a copy only when it saves at least a fifth', () => {
    expect(worthKeeping(100, 80)).toBe(true)
    expect(worthKeeping(100, 81)).toBe(false)
    expect(worthKeeping(100, 0)).toBe(false)
  })

  it('swaps video sources in theme HTML that have a copy', () => {
    const html =
      '<video><source src="https://c.x/a.mp4" type="video/mp4"></video><img src="https://c.x/a.jpg">'
    expect(videoSources(html)).toEqual(['https://c.x/a.mp4'])
    const copies = new Map([['https://c.x/a.mp4', 'https://c.x/a.small.mp4']])
    expect(withCompactVideos(html, copies)).toContain('src="https://c.x/a.small.mp4"')
  })
})

describe('enqueueCompactVideo', () => {
  it('keys the job by media id, so a repeat (upload, then the backfill sweep) is a no-op', async () => {
    const { queue, calls } = recordingQueue()
    await enqueueCompactVideo(queue, { storeId: 's1', mediaId: 'm1' })
    expect(calls[0]?.[0]).toBe(COMPACT_VIDEO_JOB)
    expect(calls[0]?.[2]).toMatchObject({ jobId: 'm1-video', attempts: 2 })
    expect(calls[0]?.[2]).not.toHaveProperty('priority')
  })

  it('puts a backfill job behind uploads', async () => {
    const { queue, calls } = recordingQueue()
    await enqueueCompactVideo(queue, { storeId: 's1', mediaId: 'm1' }, { backfill: true })
    expect(calls[0]?.[2]).toMatchObject({ jobId: 'm1-video', priority: BACKFILL_PRIORITY })
  })

  it('never throws when the queue is down', async () => {
    const { queue } = recordingQueue(true)
    await expect(
      enqueueCompactVideo(queue, { storeId: 's1', mediaId: 'm1' }),
    ).resolves.toBeUndefined()
  })
})

describe('first-frame posters', () => {
  it('keys the poster beside the video, like its smaller copy', () => {
    expect(videoPosterKey('stores/s/media/abc-hero.mp4')).toBe(
      'stores/s/media/abc-hero.poster.webp',
    )
    expect(videoPosterKey('stores/s/media/abc-hero.MOV')).toBe(
      'stores/s/media/abc-hero.poster.webp',
    )
  })

  it('sizes a desktop poster 1280 wide and a phone (portrait) one 750, never upscaled', () => {
    expect(posterWidthFor(1920, 1080)).toBe(POSTER_WIDTH)
    expect(posterWidthFor(1080, 1920)).toBe(POSTER_PORTRAIT_WIDTH)
    expect(posterWidthFor(640, 360)).toBe(640)
    expect(posterWidthFor(1000, 1000)).toBe(POSTER_WIDTH > 1000 ? 1000 : POSTER_WIDTH)
  })
})
