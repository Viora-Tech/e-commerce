'use client'

import { LinkIcon, MoreHorizontal, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import MediaPickDialog, { type PickedMedia } from '@/components/media/media-pick-dialog'
import { isVideoMedia } from '@/components/media/media-pick-types'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_INPUT } from '@/lib/customize-field-styles'
import { imageFileName } from '@/lib/customize-image-file'
import { videoLinkId } from '@/lib/customize-video'
import SettingsSegmented from './settings-segmented'
import VideoLinkFound from './video-link-found'

type VideoSourceFieldProps = {
  id?: string | undefined
  /** The setting's own name ("Video", "Phone video"). */
  label: string
  value: string | undefined
  onChange: (value: string) => void
  readOnly?: boolean | undefined
  /** `embed`: a YouTube or Vimeo link plays too. `file`: a background video, video files only. */
  kind: 'embed' | 'file'
}

type Source = 'upload' | 'link'

/**
 * Shopify's video setting (Figma "Editor sidebars · Shopify copy", frame 57): Upload picks a video
 * from Files through the same dialog as a picture, Link takes an address and shows what it found.
 */
export default function VideoSourceField({
  id,
  label,
  value,
  onChange,
  readOnly,
  kind,
}: VideoSourceFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.video)
  /** The side the merchant opened; until then the side that holds the video. */
  const [opened, setOpened] = useState<Source | null>(null)
  const [picking, setPicking] = useState(false)

  // Event handlers
  const handlePick = (media: PickedMedia | null) => {
    setPicking(false)
    if (!media) return
    if (!isVideoMedia(media.contentType)) {
      toast.error(copy.notVideo)
      return
    }
    setOpened('upload')
    onChange(media.url)
  }

  // Render logic
  const url = value?.trim() ?? ''
  const link = videoLinkId(url)
  const source = opened ?? (link ? 'link' : 'upload')
  const file = url && !link ? url : ''

  return (
    <div className="flex flex-col gap-3">
      <SettingsSegmented<Source>
        label={copy.source(label)}
        hideLabel
        options={[
          { label: copy.upload, value: 'upload' },
          { label: copy.link, value: 'link' },
        ]}
        value={source}
        onChange={setOpened}
      />
      {source === 'link' ? (
        <>
          <div className="relative">
            <LinkIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-foreground"
            />
            <Input
              id={id}
              type="url"
              aria-label={copy.linkLabel(label)}
              value={value ?? ''}
              onChange={(e) => {
                // Typing a file's address must not jump to the other side.
                setOpened('link')
                onChange(e.target.value)
              }}
              placeholder={kind === 'embed' ? copy.embedPlaceholder : copy.filePlaceholder}
              disabled={readOnly}
              size="lg"
              className={`${FIELD_INPUT} pl-9`}
            />
          </div>
          {link && kind === 'embed' ? <VideoLinkFound key={link.id} link={link} /> : null}
          {link && kind === 'file' ? (
            <p className="text-xs text-danger">{copy.fileOnly}</p>
          ) : !url ? (
            <p className="text-xs text-muted-foreground">
              {kind === 'embed' ? copy.embedHint : copy.fileHint}
            </p>
          ) : null}
        </>
      ) : file ? (
        <div className="flex items-center gap-2">
          <video
            src={`${file}#t=0.5`}
            muted
            playsInline
            preload="metadata"
            className="h-10 w-16 shrink-0 rounded-md bg-foreground object-cover"
          />
          <p
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            title={imageFileName(file)}
          >
            {imageFileName(file)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => setPicking(true)}
          >
            {copy.change}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  disabled={readOnly}
                  aria-label={copy.more}
                  title={copy.more}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="min-w-36">
              <DropdownMenuItem variant="destructive" onClick={() => onChange('')}>
                <Trash2 aria-hidden />
                {copy.remove}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        <div className="flex min-h-20 items-center justify-center rounded-lg border border-dashed border-border bg-muted/60">
          <Button
            id={id}
            type="button"
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => setPicking(true)}
          >
            {copy.select}
          </Button>
        </div>
      )}
      <MediaPickDialog
        open={picking}
        title={copy.dialog}
        startWith="video"
        onClose={() => setPicking(false)}
        onPick={handlePick}
      />
    </div>
  )
}
