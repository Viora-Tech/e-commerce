'use client'

import { useEffect, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { videoLength } from '@/lib/customize-video'

type VideoLinkFoundProps = { link: { provider: 'youtube' | 'vimeo'; id: string } }

type Found = Awaited<ReturnType<typeof api.media.videoLink>>

/** The video behind a pasted YouTube or Vimeo link: its picture, title and length (frame 57). */
export default function VideoLinkFound({ link: { provider, id } }: VideoLinkFoundProps) {
  // Hooks
  const copy = useCopy(customizeContent.video)
  /** `undefined` while it is being looked up, null when the service has no such video. */
  const [found, setFound] = useState<Found | undefined>(undefined)
  useEffect(() => {
    let live = true
    api.media
      .videoLink({ provider, id })
      .catch(() => null)
      .then((info) => {
        if (live) setFound(info)
      })
    return () => {
      live = false
    }
  }, [provider, id])

  // Render logic
  const title = found
    ? `${found.title}${found.seconds ? ` (${videoLength(found.seconds)})` : ''}`
    : found === null
      ? copy.notFound
      : copy.looking

  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted p-2" aria-live="polite">
      {found?.thumbnail ? (
        // biome-ignore lint/performance/noImgElement: a picture on YouTube's or Vimeo's own host, shown only here.
        <img
          src={found.thumbnail}
          alt=""
          className="h-8 w-14 shrink-0 rounded-sm bg-foreground object-cover"
        />
      ) : (
        <span aria-hidden className="h-8 w-14 shrink-0 rounded-sm bg-foreground/80" />
      )}
      <p className="line-clamp-2 min-w-0 text-xs leading-[1.125rem] text-foreground" title={title}>
        {title}
      </p>
    </div>
  )
}
