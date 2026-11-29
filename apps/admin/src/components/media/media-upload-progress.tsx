'use client'

import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import type { PendingUpload } from './use-upload-queue'

type MediaUploadProgressProps = {
  pending: PendingUpload[]
}

/** Files still uploading, in their own card above the list: a preview, the name and the percent. */
export default function MediaUploadProgress({ pending }: MediaUploadProgressProps) {
  // Hooks
  const { tile: copy } = useCopy(mediaContent)

  // Early returns
  if (pending.length === 0) return null

  // Render logic
  return (
    <ul className="flex flex-col rounded-lg border surface-card" aria-live="polite">
      {pending.map((p) => {
        const pct = Math.round(p.progress * 100)
        return (
          <li
            key={p.key}
            className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-0"
          >
            <span className="flex size-10 shrink-0 overflow-hidden rounded-md border bg-muted">
              {p.file.type.startsWith('video/') ? (
                <video
                  src={p.previewUrl}
                  muted
                  playsInline
                  preload="metadata"
                  className="size-full object-cover opacity-60"
                />
              ) : (
                /* biome-ignore lint/performance/noImgElement: object URL preview while uploading. */
                <img src={p.previewUrl} alt="" className="size-full object-cover opacity-60" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body text-ink-strong">{p.name}</span>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-muted">
                <span
                  className={
                    p.error
                      ? 'block h-full rounded-full bg-destructive'
                      : 'block h-full rounded-full bg-primary transition-[width]'
                  }
                  style={{ width: `${p.error ? 100 : pct}%` }}
                />
              </span>
            </span>
            <span
              className={
                p.error
                  ? 'shrink-0 text-caption text-destructive'
                  : 'shrink-0 text-caption text-muted-foreground tabular-nums'
              }
            >
              {p.error ? copy.failed : copy.uploading(pct)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
