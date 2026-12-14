'use client'

import { ImageIcon, Search, Upload } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { displayName } from '@/components/media/file-meta'
import type { MediaItem } from '@/components/media/media-pick-types'
import { useUploadQueue } from '@/components/media/use-upload-queue'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { routes } from '@/lib/routes'
import PanelTitle from './panel-title'

/** The newest pictures the panel lists; the rest are a search away (or in Content › Files). */
const PER_PAGE = 42

/**
 * The rail's Media panel (frame 31): the store's pictures, the same files the image settings'
 * "Select file" dialog lists. "Upload" in the head, a search, then a 2-column grid with each
 * file's name; a picture opens its page in Content › Files in a new tab.
 */
export default function MediaPanel() {
  // Hooks
  const copy = useCopy(customizeContent.panels)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<MediaItem[] | null>(null)
  const [failed, setFailed] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const queue = useUploadQueue((done) =>
    setItems((list) => [
      { ...done, key: null, size: null, usedBy: 0 } as MediaItem,
      ...(list ?? []),
    ]),
  )
  useEffect(() => {
    let live = true
    const handle = setTimeout(
      () => {
        setFailed(false)
        api.media
          .list({
            page: 1,
            perPage: PER_PAGE,
            search: query.trim() || undefined,
            fileType: 'image',
          })
          .then(
            (r) => live && setItems(r.items),
            () => live && setFailed(true),
          )
      },
      query ? 250 : 0,
    )
    return () => {
      live = false
      clearTimeout(handle)
    }
  }, [query])

  // Event handlers
  const handleFiles = (files: FileList | null) => {
    if (files?.length) void queue.start(Array.from(files))
    if (input.current) input.current.value = ''
  }

  // Render logic
  const uploading = queue.pending.filter((p) => !p.error)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelTitle
        title={copy.media}
        action={
          <Button variant="ghost" onClick={() => input.current?.click()}>
            <Upload aria-hidden />
            {copy.mediaUpload}
          </Button>
        }
      />
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={copy.mediaUpload}
        onChange={(e) => handleFiles(e.target.files)}
      />
      <div className="relative mx-2 mb-2">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={copy.mediaSearch}
          aria-label={copy.mediaSearch}
          className="h-8 rounded-lg pl-9 text-caption"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {failed ? (
          <p className="px-2 py-4 text-xs text-destructive">{copy.mediaFailed}</p>
        ) : items === null ? (
          <div aria-busy className="grid grid-cols-2 gap-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="aspect-[4/3] rounded-lg" />
            ))}
          </div>
        ) : items.length === 0 && uploading.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <span className="flex size-10 items-center justify-center rounded-[0.625rem] bg-muted text-muted-foreground [&_svg]:size-5">
              <ImageIcon aria-hidden weight="duotone" />
            </span>
            <p className="text-caption text-muted-foreground">
              {query.trim() ? copy.mediaNoMatch : copy.mediaEmpty}
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-x-2 gap-y-2.5">
            {uploading.map((p) => (
              <li key={p.key} className="flex min-w-0 flex-col gap-1">
                <Skeleton className="aspect-[4/3] rounded-lg" />
                <span className="truncate text-micro text-muted-foreground">{p.name}</span>
              </li>
            ))}
            {items.map((item) => {
              const name = displayName(item)
              return (
                <li key={item.id}>
                  <a
                    href={routes.content.file(item.id)}
                    target="_blank"
                    rel="noreferrer"
                    title={name}
                    className={`group flex min-w-0 flex-col gap-1 rounded-lg ${CHROME_FOCUS}`}
                  >
                    <span className="relative aspect-[4/3] overflow-hidden rounded-lg bg-muted ring-1 ring-border ring-inset">
                      <Image
                        src={item.url}
                        alt={item.alt ?? ''}
                        fill
                        sizes="8rem"
                        className="object-cover transition-opacity group-hover:opacity-90"
                      />
                    </span>
                    <span className="truncate text-micro text-muted-foreground">{name}</span>
                  </a>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
