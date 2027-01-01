'use client'

import type { ThemeMediaRef } from '@commerce/core/theme'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import Image from '@/components/layout/app-image'
import MediaPickDialog from '@/components/media/media-pick-dialog'
import { preferencesContent } from '@/data/preferences'
import { useCopy } from '@/hooks/use-copy'

type SocialImageFieldProps = {
  value: ThemeMediaRef | null
  onChange: (value: ThemeMediaRef | null) => void
  /** The share card's lines under the picture, as a shared link shows: address, title, store. */
  host: string
  title: string
  storeName: string
}

/**
 * Shopify's social sharing tile: the picture at share-card shape (empty, "Add image" and the
 * recommended size), which opens the media library, and under it the link's address, title and
 * store name as a shared link shows them. Change and Remove follow once there is a picture.
 */
export default function SocialImageField({
  value,
  onChange,
  host,
  title,
  storeName,
}: SocialImageFieldProps) {
  // Hooks
  const copy = useCopy(preferencesContent.social)
  const [picking, setPicking] = useState(false)

  // Event handlers
  const handlePick = (media: { id: string; url: string } | null) => {
    setPicking(false)
    if (media) onChange({ mediaId: media.id, url: media.url })
  }

  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-lg border border-border">
        <button
          type="button"
          onClick={() => setPicking(true)}
          aria-label={value ? copy.change : copy.pick}
          className="relative flex aspect-[1200/628] w-full flex-col items-center justify-center gap-1 bg-muted px-4 text-center transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {value ? (
            <Image src={value.url} alt="" fill sizes="20rem" className="object-cover" />
          ) : (
            <>
              <span className="text-body font-medium text-ink-strong">{copy.pick}</span>
              <span className="text-caption text-muted-foreground">{copy.placeholderHint}</span>
            </>
          )}
        </button>
        <div className="flex flex-col gap-0.5 border-t border-border p-2.5">
          <span className="truncate text-micro text-muted-foreground uppercase">{host}</span>
          <span className="truncate text-body font-semibold text-ink-strong">{title}</span>
          <span className="truncate text-caption text-muted-foreground">{storeName}</span>
        </div>
      </div>
      {value ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
            {copy.remove}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
            {copy.change}
          </Button>
        </div>
      ) : null}
      <MediaPickDialog
        open={picking}
        title={copy.dialog}
        empty={copy.empty}
        onClose={() => setPicking(false)}
        onPick={handlePick}
      />
    </div>
  )
}
