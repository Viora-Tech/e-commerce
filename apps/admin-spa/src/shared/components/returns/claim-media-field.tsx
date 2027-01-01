'use client'

import { Trash2, Upload, Video } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import FileDropzone from '@/components/fields/file-dropzone'
import { returnDetailContent } from '@/data/returns'
import { createClaimContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { uploadFile } from '@/lib/upload'
import { CLAIM_PHOTO_MAX, type ClaimMedia } from './claim-types'

type ClaimMediaFieldProps = { media: ClaimMedia[]; onChange: (media: ClaimMedia[]) => void }

/** Up to three photos and one video of the fault, kept with the shop's files. */
export default function ClaimMediaField({ media, onChange }: ClaimMediaFieldProps) {
  // Hooks
  const copy = useCopy(createClaimContent)
  const { photoAlt } = useCopy(returnDetailContent)
  const [uploading, setUploading] = useState(false)

  // Event handlers
  const handleFiles = async (files: File[]) => {
    setUploading(true)
    let next = media
    try {
      for (const file of files) {
        const video = file.type.startsWith('video/')
        const full = next.filter((m) => m.video === video).length >= (video ? 1 : CLAIM_PHOTO_MAX)
        if (full) {
          toast.error(copy.addMediaHint)
          continue
        }
        const { url } = await uploadFile(file)
        next = [...next, { url, video }]
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.uploadFailed)
    } finally {
      onChange(next)
      setUploading(false)
    }
  }

  // Render logic
  const full = media.length > CLAIM_PHOTO_MAX

  return (
    <div className="flex flex-col gap-3">
      {media.length > 0 ? (
        <ul className="flex flex-wrap gap-3">
          {media.map((m, i) => (
            <li key={m.url} className="flex flex-col items-center gap-1">
              <span className="flex size-20 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
                {m.video ? (
                  <Video aria-hidden="true" className="size-6 text-muted-foreground" />
                ) : (
                  // biome-ignore lint/performance/noImgElement: an upload on the store's storage.
                  <img src={m.url} alt={photoAlt(i + 1)} className="size-full object-cover" />
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange(media.filter((x) => x.url !== m.url))}
              >
                <Trash2 aria-hidden="true" />
                {copy.removeMedia}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {full ? null : (
        <FileDropzone
          accept="image/jpeg,image/png,image/webp,video/mp4"
          icon={Upload}
          uploading={uploading}
          disabled={uploading}
          compact={media.length > 0}
          copy={{
            idle: copy.addMedia,
            active: copy.addMedia,
            hint: copy.addMediaHint,
            uploading: copy.uploading,
          }}
          onFiles={handleFiles}
        />
      )}
    </div>
  )
}
