'use client'

import { type FocalPoint, focalToObjectPosition, normaliseFocal } from '@commerce/blocks/media'
import { ImageIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import ImageFocalPreview from './image-focal-preview'

type FocalPointDialogProps = {
  url: string
  alt: string
  focal: unknown
  onClose: () => void
  /** Null: back to the centre, which is what a picture without a focal point does. */
  onSave: (focal: FocalPoint | null) => void
}

/** The two crops beside the picture: a wide desktop banner and a tall phone one. */
const CROPS = [
  { key: 'focalDesktop', box: 'aspect-[18/7] w-full' },
  { key: 'focalPhone', box: 'aspect-[5/8] w-15' },
] as const

/**
 * "Focal point" from an image's ⋯ menu (Figma "Editor sidebars · Shopify copy", frame 56): the
 * picture with a white ring to drag, and a desktop and a phone crop beside it that follow. Nothing
 * changes on the page until Save. A picture whose file is missing says so instead.
 */
export default function FocalPointDialog({
  url,
  alt,
  focal,
  onClose,
  onSave,
}: FocalPointDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.image)
  const [point, setPoint] = useState<FocalPoint | null>(() => normaliseFocal(focal))
  /** The picture's file did not load: there is nothing to put a point on. */
  const [missing, setMissing] = useState(false)

  // Render logic
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      {/* The shell's one width (38rem) instead of the drawn 35rem: every admin dialog is the same. */}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.focal}</DialogTitle>
          <DialogDescription>{copy.focalHint}</DialogDescription>
        </DialogHeader>
        {missing ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-2 rounded-lg bg-muted px-4 py-10 text-center"
          >
            <ImageIcon aria-hidden className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">{copy.focalMissing}</p>
            <p className="text-xs text-muted-foreground">{copy.focalMissingHint}</p>
          </div>
        ) : (
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <ImageFocalPreview url={url} alt={alt} focal={point} onFocal={setPoint} />
            </div>
            <div className="flex w-45 shrink-0 flex-col gap-3">
              {CROPS.map(({ key, box }) => (
                <figure key={key} className="flex flex-col gap-1.5">
                  <figcaption className="text-xs text-muted-foreground">{copy[key]}</figcaption>
                  {/* biome-ignore lint/performance/noImgElement: the merchant's own file, already loaded beside it. */}
                  <img
                    src={url}
                    alt=""
                    onError={() => setMissing(true)}
                    style={{ objectPosition: focalToObjectPosition(point) }}
                    className={`${box} rounded-md bg-muted object-cover`}
                  />
                </figure>
              ))}
            </div>
          </div>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={!point || missing}
            onClick={() => setPoint(null)}
          >
            {copy.focalReset}
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {copy.focalCancel}
            </Button>
            <Button type="button" disabled={missing} onClick={() => onSave(point)}>
              {copy.focalSave}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
