/** How an embedded player starts: not at all, on its own without sound, or with sound (a press). */
type EmbedPlay = {
  autoplay?: boolean | 'sound' | undefined
  loop?: boolean | undefined
  /** The player's own controls; left out (blocks saved before the setting) keeps its default. */
  controls?: boolean | undefined
}

/** A YouTube or Vimeo address's service and video id; null for anything else. */
export function videoLinkId(url: string): { provider: 'youtube' | 'vimeo'; id: string } | null {
  const yt = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/)
  if (yt?.[1]) return { provider: 'youtube', id: yt[1] }
  const vimeo = url.match(/vimeo\.com\/(?:video\/)?(\d+)/)
  return vimeo?.[1] ? { provider: 'vimeo', id: vimeo[1] } : null
}

/**
 * YouTube and Vimeo links as privacy-friendly embed URLs, or null for anything
 * else (which then plays as a video file). Shared by the Video section and the
 * Video element. `play` adds the player's own switches; without it the address is bare.
 */
export function videoEmbedUrl(url: string, play: EmbedPlay = {}): string | null {
  const video = videoLinkId(url)
  if (!video) return null
  const youtube = video.provider === 'youtube'
  const params = new URLSearchParams()
  // Vimeo's "do not track": no cookies or viewing stats (YouTube's nocookie address does the same).
  if (!youtube) params.set('dnt', '1')
  if (play.autoplay) params.set('autoplay', '1')
  if (play.autoplay === true) params.set(youtube ? 'mute' : 'muted', '1')
  if (play.loop) {
    params.set('loop', '1')
    // YouTube only loops a playlist: one of this video alone.
    if (youtube) params.set('playlist', video.id)
  }
  if (play.controls !== undefined) params.set('controls', play.controls ? '1' : '0')
  const base = youtube
    ? `https://www.youtube-nocookie.com/embed/${video.id}`
    : `https://player.vimeo.com/video/${video.id}`
  const query = params.toString()
  return query ? `${base}?${query}` : base
}

/** A video file URL only when it is a web address; anything else plays nothing. */
export const safeVideoFile = (url: string): string | null =>
  /^https?:\/\//i.test(url.trim()) || /^\/(?!\/)/.test(url.trim()) ? url.trim() : null
