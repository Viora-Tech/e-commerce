// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STOP_GRACE_MS, VIDEO_STOP_SCRIPT } from './liquid-video-stop'

/** SOURCE OF TRUTH: stopping an autoplaying theme video — WHAT: `preload = 'none'; load()` ends the download, once, and never starts the clip again unseen / WHY: a carousel fetched its first clip from the top at every turn. jsdom plays nothing: the native calls are stand-ins. */

const SRC = 'https://cdn.example/media/clip.mp4'
const load = vi.fn()
const play = vi.fn(() => Promise.resolve())

function clip(attrs = 'autoplay'): HTMLVideoElement {
  document.body.innerHTML = `<video muted ${attrs}><source src="${SRC}"></video>`
  const video = document.querySelector('video') as HTMLVideoElement
  Object.defineProperty(video, 'currentSrc', { value: SRC })
  Object.defineProperty(video, 'readyState', { value: 4 })
  return video
}

const stop = (video: HTMLVideoElement) => {
  video.preload = 'none'
  video.load()
}

describe('a theme that stops its autoplaying clip', () => {
  let state: DocumentReadyState = 'complete'
  const proto = HTMLMediaElement.prototype

  beforeEach(() => {
    vi.useFakeTimers()
    load.mockClear()
    play.mockClear()
    proto.load = load
    proto.play = play
    Reflect.deleteProperty(window, '__commerceVideoStop')
    vi.spyOn(document, 'readyState', 'get').mockImplementation(() => state)
    state = 'complete'
    new Function('window', VIDEO_STOP_SCRIPT)(window)
  })
  afterEach(() => vi.useRealTimers())

  it('ends the download and does not start it over', () => {
    const video = clip()
    stop(video)
    stop(video)
    expect(load).not.toHaveBeenCalled()
    vi.advanceTimersByTime(STOP_GRACE_MS)
    expect(load).toHaveBeenCalledTimes(1)
    expect(video.hasAttribute('autoplay')).toBe(false)
  })

  it('keeps what is downloaded when the clip plays again at once', () => {
    const video = clip()
    stop(video)
    void video.play()
    vi.advanceTimersByTime(STOP_GRACE_MS * 2)
    expect(load).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('goes on from the top while the page is still loading', () => {
    state = 'interactive'
    const video = clip()
    stop(video)
    expect(load).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledTimes(1)
    expect(video.hasAttribute('autoplay')).toBe(true)
  })

  it('leaves every other load alone', () => {
    stop(clip(''))
    expect(load).toHaveBeenCalledTimes(1)
    const swapped = clip()
    swapped.querySelector('source')?.setAttribute('src', 'https://cdn.example/media/other.mp4')
    stop(swapped)
    expect(load).toHaveBeenCalledTimes(2)
    clip().load()
    expect(load).toHaveBeenCalledTimes(3)
  })
})
