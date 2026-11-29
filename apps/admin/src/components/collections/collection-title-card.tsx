'use client'

import type { CollectionStatus } from '@commerce/core/collections'
import { Globe, ImagePlus, Website, X } from '@commerce/ui/icons'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import FallbackImage from '@/components/layout/fallback-image'
import MediaPickDialog from '@/components/media/media-pick-dialog'
import { collectionDetailContent, collectionFormContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'

type CollectionTitleCardProps = {
  title: string
  imageUrl: string | null
  status: CollectionStatus
  /** Alternate template; blank is the default one. */
  templateSuffix: string
  onChange: (patch: {
    title?: string
    imageMediaId?: string | null
    imageUrl?: string | null
  }) => void
}

const PILL =
  'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-caption text-muted-foreground [&_svg]:size-4'

/**
 * Top card of Shopify's collection page: the image tile (opens the media picker), the
 * "Collection title" label over a large title field, then the store and template pills.
 * Visibility and template are edited in their side cards; the pills show what is set.
 */
export default function CollectionTitleCard({
  title,
  imageUrl,
  status,
  templateSuffix,
  onChange,
}: CollectionTitleCardProps) {
  // Hooks
  const detail = useCopy(collectionDetailContent)
  const { details } = useCopy(collectionFormContent)
  const [picking, setPicking] = useState(false)

  // Event handlers
  const handlePicked = (media: { id: string; url: string } | null) => {
    setPicking(false)
    onChange({ imageMediaId: media?.id ?? null, imageUrl: media?.url ?? null })
  }

  // Render logic
  const copy = detail.header

  return (
    <DataCard>
      <div className="flex items-start gap-4">
        <div className="group/tile relative shrink-0">
          <button
            type="button"
            onClick={() => setPicking(true)}
            aria-label={imageUrl ? copy.changeImage : copy.addImage}
            title={imageUrl ? copy.changeImage : copy.addImage}
            className="flex size-24 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/60 text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FallbackImage
              src={imageUrl}
              className="size-full object-cover"
              fallback={<ImagePlus className="size-6" aria-hidden />}
            />
          </button>
          {imageUrl ? (
            <button
              type="button"
              onClick={() => handlePicked(null)}
              aria-label={detail.image.remove}
              title={detail.image.remove}
              className="absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground opacity-0 transition-opacity group-hover/tile:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-2">
          <label htmlFor="collection-title" className="text-caption text-muted-foreground">
            {copy.titleLabel}
          </label>
          <input
            id="collection-title"
            value={title}
            placeholder={details.titlePlaceholder}
            onChange={(e) => onChange({ title: e.target.value })}
            className="w-full min-w-0 rounded-md bg-transparent text-2xl font-semibold text-ink-strong outline-none placeholder:text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <span className={PILL}>
              <Globe aria-hidden />
              {status === 'active' ? detail.visibility.chipOn : detail.visibility.chipOff}
            </span>
            <span className={PILL}>
              <Website aria-hidden />
              {templateSuffix ? copy.template(templateSuffix) : copy.defaultTemplate}
            </span>
          </div>
        </div>
      </div>
      <MediaPickDialog
        open={picking}
        title={details.pickImage}
        onClose={() => setPicking(false)}
        onPick={handlePicked}
      />
    </DataCard>
  )
}
