'use client'

import { useState } from 'react'
import AccountError from '@/components/account/account-error'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { returnsPageContent } from '@/data/returns-page'
import { CLAIM_PHOTO_TYPES, CLAIM_PHOTOS, CLAIM_VIDEO_TYPES } from '@/lib/claim-file-rules'
import type { ReturnsFile } from '@/lib/returns-draft'
import { uploadClaimFile } from '@/lib/upload-claim-file'

type ReturnsUploadsProps = {
  files: ReturnsFile[]
  /** Whether the store wants the unboxing video for this reason. */
  videoRequired: boolean
  /** A refund needs at least one photo. */
  photosRequired?: boolean
  /** A warranty claim or a refund can carry a video; an exchange cannot. */
  withVideo: boolean
  disabled: boolean
  onChange: (files: ReturnsFile[]) => void
  onBusy: (busy: boolean) => void
}

const copy = returnsPageContent.what
/** Small files go through the public page's own route, which checks its order cookie. */
const ENDPOINT = '/returns/files'
const TILE =
  'flex min-h-24 cursor-pointer flex-col items-start gap-1.5 rounded-ck border border-dashed border-ck-line-strong p-4 focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed has-disabled:opacity-60'

/** The two dashed tiles of Figma 1418:358, each saving its file as soon as it is picked. */
export default function ReturnsUploads({
  files,
  videoRequired,
  photosRequired = false,
  withVideo,
  disabled,
  onChange,
  onBusy,
}: ReturnsUploadsProps) {
  // Hooks
  const [uploading, setUploading] = useState<'video' | 'photo' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handlePick =
    (kind: 'video' | 'photo') => async (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = Array.from(e.target.files ?? [])
      e.target.value = ''
      if (picked.length === 0) return
      setError(null)
      setUploading(kind)
      onBusy(true)
      let next = files
      try {
        for (const file of picked) {
          const isVideo = file.type.startsWith('video/')
          if (next.filter((f) => f.video === isVideo).length >= (isVideo ? 1 : CLAIM_PHOTOS)) {
            throw new Error(aftercareContent.errors.tooMany)
          }
          next = [...next, await uploadClaimFile(file, ENDPOINT)]
          onChange(next)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : aftercareContent.errors.uploadFailed)
      } finally {
        setUploading(null)
        onBusy(false)
      }
    }
  const handleRemove = (url: string) => onChange(files.filter((f) => f.url !== url))

  // Render logic
  const photos = files.filter((f) => !f.video)
  const video = files.find((f) => f.video) ?? null

  const off = disabled || uploading !== null

  return (
    <div className="flex flex-col gap-3">
      <div className={`grid gap-3 ${withVideo ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {withVideo ? (
          <label className={TILE}>
            <CheckoutIcon
              name={uploading === 'video' ? 'spinner' : video ? 'check' : 'plus'}
              className={`size-5.5 text-ck-accent-lift ${uploading === 'video' ? 'animate-spin motion-reduce:animate-none' : ''}`}
            />
            <span className="text-[0.875rem] font-semibold">{copy.video}</span>
            <span className="text-[0.75rem] text-ck-muted">
              {uploading === 'video'
                ? copy.uploading
                : videoRequired
                  ? copy.videoRequired
                  : copy.videoOptional}
            </span>
            <input
              type="file"
              accept={Object.keys(CLAIM_VIDEO_TYPES).join(',')}
              className="sr-only"
              disabled={off || video !== null}
              onChange={handlePick('video')}
            />
          </label>
        ) : null}
        <label className={TILE}>
          <CheckoutIcon
            name={uploading === 'photo' ? 'spinner' : 'plus'}
            className={`size-5.5 text-ck-accent-lift ${uploading === 'photo' ? 'animate-spin motion-reduce:animate-none' : ''}`}
          />
          <span className="text-[0.875rem] font-semibold">{copy.photos}</span>
          <span className="text-[0.75rem] text-ck-muted">
            {uploading === 'photo'
              ? copy.uploading
              : photosRequired
                ? copy.photosRequired
                : copy.photosHint}
          </span>
          <input
            type="file"
            multiple
            accept={Object.keys(CLAIM_PHOTO_TYPES).join(',')}
            className="sr-only"
            disabled={off || photos.length >= CLAIM_PHOTOS}
            onChange={handlePick('photo')}
          />
        </label>
      </div>
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {files.map((f) => (
            <li key={f.url} className="flex flex-col items-center">
              <span className="flex size-16 items-center justify-center overflow-hidden rounded-ck bg-ck-soft text-[0.6875rem] text-ck-muted">
                {f.video ? (
                  copy.video
                ) : (
                  // biome-ignore lint/performance/noImgElement: the shopper's own upload on the store's storage.
                  <img src={f.url} alt="" className="size-full! object-cover" />
                )}
              </span>
              <button
                type="button"
                disabled={off}
                onClick={() => handleRemove(f.url)}
                className="inline-flex min-h-11 items-center rounded-sm bg-transparent! px-1! text-[0.75rem]! text-ck-ink! underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
              >
                {copy.remove}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <AccountError message={error} />
    </div>
  )
}
