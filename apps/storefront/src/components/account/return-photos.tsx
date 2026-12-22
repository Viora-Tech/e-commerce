'use client'

import { RETURN_PHOTO_MAX_BYTES } from '@commerce/storage/keys'
import { useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsContent } from '@/data/returns'
import { uploadReturnPhotoAction } from '@/lib/return-actions'
import AccountError from './account-error'
import ClaimSection from './claim-section'

type ReturnPhotosProps = {
  /** The card's id: "Send return request" scrolls here while no photo is added. */
  id: string
  photos: string[]
  /** "Add at least 1 photo" after Send with none added; the card turns red with it. */
  missing: string | null
  onChange: (next: string[]) => void
  disabled: boolean
}

const copy = returnsContent.form
const MAX_PHOTOS = 3
const TYPES = ['image/jpeg', 'image/png', 'image/webp']
/** The same square tiles as the warranty claim's photos. */
const TILE =
  'flex size-18 flex-col items-center justify-center gap-1 overflow-hidden rounded-ck border text-[0.75rem] text-ck-muted'

/** One to three photos, each uploaded as soon as it is picked, drawn as the claim form's tiles. */
export default function ReturnPhotos({
  id,
  photos,
  missing,
  onChange,
  disabled,
}: ReturnPhotosProps) {
  // Hooks
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handlePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    if (photos.length >= MAX_PHOTOS) return setError(copy.errors.photoLimit)
    if (!TYPES.includes(file.type)) return setError(copy.errors.photoType)
    if (file.size > RETURN_PHOTO_MAX_BYTES) return setError(copy.errors.photoSize)
    setUploading(true)
    try {
      const form = new FormData()
      form.set('photo', file)
      const r = await uploadReturnPhotoAction(form)
      if (r.ok) onChange([...photos, r.url])
      else setError(r.error)
    } catch {
      setError(copy.errors.photoFailed)
    } finally {
      setUploading(false)
    }
  }

  const handleRemove = (url: string) => onChange(photos.filter((p) => p !== url))

  // Render logic
  const off = disabled || uploading

  return (
    <ClaimSection id={id} title={copy.photosHeading} error={missing}>
      <ul className="flex flex-wrap gap-2">
        {photos.map((url) => (
          <li key={url} className="flex flex-col items-center">
            <span className={`${TILE} border-ck-line bg-ck-soft`}>
              {/* biome-ignore lint/performance/noImgElement: the shopper's own upload on the store's storage. */}
              <img src={url} alt="" className="size-full! object-cover" />
            </span>
            <button
              type="button"
              disabled={disabled}
              aria-label={copy.removePhoto}
              onClick={() => handleRemove(url)}
              className="inline-flex min-h-11 items-center rounded-sm bg-transparent! px-1! text-[0.8125rem]! text-ck-ink! underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
            >
              {copy.remove}
            </button>
          </li>
        ))}
        {photos.length < MAX_PHOTOS ? (
          <li>
            <label
              className={`${TILE} cursor-pointer border-dashed border-ck-line-strong focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed has-disabled:opacity-60`}
            >
              <CheckoutIcon
                name={uploading ? 'spinner' : 'plus'}
                className={uploading ? 'size-5 animate-spin motion-reduce:animate-none' : 'size-5'}
              />
              {uploading ? copy.uploading : copy.photoTile}
              <input
                type="file"
                accept={TYPES.join(',')}
                aria-label={copy.addPhoto}
                className="sr-only"
                onChange={handlePick}
                disabled={off}
              />
            </label>
          </li>
        ) : null}
      </ul>
      <p className="text-[0.8125rem] text-ck-muted">{copy.photosHelp}</p>
      <AccountError message={error} />
    </ClaimSection>
  )
}
