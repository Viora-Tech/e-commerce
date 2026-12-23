'use client'

import { type ChangeEvent, useRef, useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { AccountReviewsContent } from '@/data/account-reviews'

export type ReviewPhoto = { token: string; url: string }

type ReviewPhotosProps = {
  photos: ReviewPhoto[]
  max: number
  onChange: (photos: ReviewPhoto[]) => void
  onError: (message: string | null) => void
  copy: AccountReviewsContent
  disabled: boolean
}

const ACCEPT = 'image/jpeg,image/png,image/webp'
/** Phone photos are shrunk in the browser first, as on the product page's review form. */
const LONG_EDGE = 2000
/** The Reviews app's photo endpoint; the store comes from the hostname, the shopper from the session. */
const ENDPOINT = '/reviews/photo'

/** A JPEG no longer than LONG_EDGE on its long side; the original when the browser cannot decode it. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    )
    return blob ?? file
  } catch {
    return file
  }
}

async function upload(file: File): Promise<ReviewPhoto | null> {
  const body = new FormData()
  body.set('photo', await shrink(file), file.name.replace(/\.[^.]+$/, '') || 'photo')
  const res = await fetch(ENDPOINT, { method: 'POST', body })
  const data = (await res.json().catch(() => null)) as
    | { ok: true; token: string; url: string }
    | { ok: false }
    | null
  return res.ok && data?.ok ? { token: data.token, url: data.url } : null
}

/** "Add photos (optional)" (Figma 1440:16123): the dashed box, then each photo as a removable tile. */
export default function ReviewPhotos({
  photos,
  max,
  onChange,
  onError,
  copy,
  disabled,
}: ReviewPhotosProps) {
  // Hooks
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(0)

  // Event handlers
  const handlePick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])].slice(0, max - photos.length)
    event.target.value = ''
    if (files.length === 0) return
    onError(null)
    setUploading(files.length)
    const added: ReviewPhoto[] = []
    for (const file of files) {
      const done = await upload(file).catch(() => null)
      if (done) added.push(done)
      else onError(copy.errors.photo)
      setUploading((n) => n - 1)
    }
    onChange([...photos, ...added].slice(0, max))
  }

  // Render logic
  const room = photos.length + uploading < max

  return (
    <div className="flex flex-col gap-2">
      {/* plain-element-ok: a file picker has no shadcn part; it is opened by the box below. */}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handlePick}
      />
      {photos.length > 0 || uploading > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <li
              key={p.token}
              className="relative size-16 overflow-hidden rounded-ck border border-ck-line bg-ck-soft"
            >
              {/* biome-ignore lint/performance/noImgElement: the shopper's own upload on the store's storage. */}
              <img src={p.url} alt="" className="size-full! object-cover" />
              <button
                type="button"
                aria-label={copy.removePhoto}
                disabled={disabled}
                onClick={() => onChange(photos.filter((x) => x.token !== p.token))}
                className="absolute top-0.5 right-0.5 flex size-6 touch-manipulation items-center justify-center rounded-full bg-ck-bg/90! p-0! text-ck-ink! outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
              >
                <CheckoutIcon name="plus" className="size-3.5 rotate-45" />
              </button>
            </li>
          ))}
          {Array.from({ length: uploading }, (_, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders for uploads in flight, never reordered.
              key={i}
              className="flex size-16 items-center justify-center rounded-ck border border-ck-line bg-ck-soft text-ck-muted"
              aria-label={copy.uploading}
            >
              <CheckoutIcon
                name="spinner"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            </li>
          ))}
        </ul>
      ) : null}
      {room ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => input.current?.click()}
          className="flex min-h-12 w-full touch-manipulation items-center justify-center gap-2.5 rounded-ck border! border-dashed! border-ck-line-strong! bg-transparent! px-4 text-[0.875rem]! font-medium! text-ck-muted! outline-none transition-colors duration-150 hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
        >
          <CheckoutIcon name="camera" className="size-4.5" />
          {photos.length > 0 ? copy.photosLeft(max - photos.length) : copy.photos}
        </button>
      ) : null}
    </div>
  )
}
