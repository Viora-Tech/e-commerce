'use client'

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLink,
  LinkIcon,
  Video,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { type KeyboardEvent, useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogHeader from '@/components/layout/dialog-header'
import { claimGuardContent } from '@/data/claim-guard'
import { returnDetailContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'

type ClaimMediaGalleryProps = {
  photos: readonly string[]
  videos: readonly string[]
  /** Links the customer pasted for files too big to upload. */
  links: readonly string[]
}

type Item = { kind: 'photo' | 'video'; url: string; n: number }

const TILE = 'relative size-20 overflow-hidden rounded-lg p-0'

/** The type a browser needs to play the file; `.mov` from phones is H.264 and plays as MP4. */
function videoType(url: string): string {
  const ext = url.split(/[?#]/)[0]?.split('.').pop()?.toLowerCase()
  if (ext === 'webm') return 'video/webm'
  if (ext === 'ogg' || ext === 'ogv') return 'video/ogg'
  return 'video/mp4'
}

const isWebLink = (u: string) => /^https?:\/\//i.test(u)

/** The claim's photos and videos as tiles that open a large viewer, then the customer's links. */
export default function ClaimMediaGallery({ photos, videos, links }: ClaimMediaGalleryProps) {
  // Hooks
  const { media: copy } = useCopy(claimGuardContent)
  const { photoAlt } = useCopy(returnDetailContent)
  const [open, setOpen] = useState<number | null>(null)

  // Helpers
  const step = (by: number) =>
    setOpen((i) => {
      const count = photos.length + videos.length
      return i === null ? i : (i + by + count) % count
    })

  // Event handlers
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') step(-1)
    if (e.key === 'ArrowRight') step(1)
  }

  // Render logic
  const items: Item[] = [
    ...photos.map((url, i) => ({ kind: 'photo' as const, url, n: i + 1 })),
    ...videos.map((url, i) => ({ kind: 'video' as const, url, n: i + 1 })),
  ]
  const shown = open === null ? null : items[open]
  const webLinks = links.filter(isWebLink)

  return (
    <span className="flex flex-col gap-3 pt-1">
      {items.length > 0 ? (
        <span className="flex flex-wrap gap-2">
          {items.map((item, i) => (
            <Button
              key={item.url}
              type="button"
              variant="outline"
              className={TILE}
              aria-label={item.kind === 'photo' ? copy.open(item.n) : copy.openVideo(item.n)}
              onClick={() => setOpen(i)}
            >
              {item.kind === 'photo' ? (
                // biome-ignore lint/performance/noImgElement: customer upload on the store's storage.
                <img src={item.url} alt={photoAlt(item.n)} className="size-full object-cover" />
              ) : (
                <>
                  {/* The first frame stands in for a poster; nothing plays until it is opened. */}
                  <video
                    src={`${item.url}#t=0.1`}
                    preload="metadata"
                    muted
                    playsInline
                    tabIndex={-1}
                    className="size-full bg-muted object-cover"
                  />
                  <span className="absolute inset-0 flex items-center justify-center bg-foreground/30 text-background">
                    <Video aria-hidden="true" />
                  </span>
                </>
              )}
            </Button>
          ))}
        </span>
      ) : null}
      {webLinks.length > 0 ? (
        <span className="flex flex-col gap-1">
          <span className="text-caption text-muted-foreground">{copy.links}</span>
          {webLinks.map((url) => (
            <a
              key={url}
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex min-w-0 items-center gap-1.5 text-body text-primary underline-offset-4 hover:underline"
            >
              <LinkIcon aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">{url}</span>
            </a>
          ))}
        </span>
      ) : null}
      <Dialog
        open={shown !== undefined && shown !== null}
        onOpenChange={(o) => !o && setOpen(null)}
      >
        <DialogContent size="wide" onKeyDown={handleKeyDown}>
          <DialogHeader>
            <DialogTitle>{copy.viewer}</DialogTitle>
            <DialogDescription>
              {open !== null ? copy.counter(open + 1, items.length) : null}
            </DialogDescription>
          </DialogHeader>
          {shown ? (
            <div className="flex flex-col gap-3">
              <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-lg bg-muted">
                {shown.kind === 'photo' ? (
                  // biome-ignore lint/performance/noImgElement: customer upload on the store's storage.
                  <img
                    src={shown.url}
                    alt={photoAlt(shown.n)}
                    className="max-h-[60svh] w-auto max-w-full object-contain"
                  />
                ) : (
                  // biome-ignore lint/a11y/useMediaCaption: a customer's own clip of the fault, no speech to caption.
                  <video
                    key={shown.url}
                    controls
                    playsInline
                    preload="metadata"
                    className="max-h-[60svh] w-full bg-foreground"
                  >
                    <source src={shown.url} type={videoType(shown.url)} />
                  </video>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<a href={shown.url} target="_blank" rel="noreferrer noopener" />}
                >
                  <ExternalLink data-icon="inline-start" aria-hidden="true" />
                  {copy.openNewTab}
                </Button>
                {items.length > 1 ? (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => step(-1)}>
                      <ChevronLeftIcon data-icon="inline-start" aria-hidden="true" />
                      {copy.previous}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => step(1)}>
                      {copy.next}
                      <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </span>
  )
}
