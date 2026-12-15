/** SOURCE OF TRUTH: a pasted YouTube or Vimeo video's title — WHAT: ask the service's public oEmbed endpoint for the title, picture and (Vimeo) length / WHY: Customize shows the video it found under the pasted link, so a wrong address is seen before it is saved. The address asked is built from the checked id, never from what was typed, so nothing else can be fetched */
import { z } from 'zod'

export const VideoLinkSchema = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('youtube'), id: z.string().regex(/^[\w-]{11}$/) }),
  z.object({ provider: z.literal('vimeo'), id: z.string().regex(/^\d{1,20}$/) }),
])
export type VideoLink = z.infer<typeof VideoLinkSchema>

/** `seconds` is null when the service does not say (YouTube never does). */
export type VideoLinkInfo = { title: string; thumbnail: string | null; seconds: number | null }

const TIMEOUT_MS = 5000

const askUrl = ({ provider, id }: VideoLink): string =>
  provider === 'youtube'
    ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`
    : `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}`

/** The video behind the link, or null when the service has none, refuses or does not answer. */
export async function videoLinkInfo(
  link: VideoLink,
  doFetch: typeof fetch = fetch,
): Promise<VideoLinkInfo | null> {
  try {
    const res = await doFetch(askUrl(link), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return null
    const body = (await res.json()) as Record<string, unknown>
    if (typeof body.title !== 'string' || !body.title.trim()) return null
    const picture = body.thumbnail_url
    return {
      title: body.title.trim(),
      thumbnail: typeof picture === 'string' && picture.startsWith('https://') ? picture : null,
      seconds: typeof body.duration === 'number' && body.duration > 0 ? body.duration : null,
    }
  } catch {
    return null
  }
}
