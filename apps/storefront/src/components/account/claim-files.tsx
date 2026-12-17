'use client'

import { useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { CLAIM_PHOTO_TYPES, CLAIM_PHOTOS, CLAIM_VIDEO_TYPES } from '@/lib/claim-file-rules'
import { type ClaimFile, uploadClaimFile } from '@/lib/upload-claim-file'
import AccountError from './account-error'

type ClaimFilesProps = {
  files: ClaimFile[]
  disabled: boolean
  onChange: (files: ClaimFile[]) => void
  onBusy: (busy: boolean) => void
}

const copy = aftercareContent.claim
const ACCEPT = [...Object.keys(CLAIM_PHOTO_TYPES), ...Object.keys(CLAIM_VIDEO_TYPES)].join(',')
const TILE =
  'flex size-18 flex-col items-center justify-center gap-1 overflow-hidden rounded-ck border text-[0.75rem] text-ck-muted'

/** Up to three photos and one short video of the fault, each saved as soon as it is picked. */
export default function ClaimFiles({ files, disabled, onChange, onBusy }: ClaimFilesProps) {
  // Hooks
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handlePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (picked.length === 0) return
    setError(null)
    setUploading(true)
    onBusy(true)
    let next = files
    try {
      for (const file of picked) {
        const video = file.type.startsWith('video/')
        if (next.filter((f) => f.video === video).length >= (video ? 1 : CLAIM_PHOTOS)) {
          throw new Error(aftercareContent.errors.tooMany)
        }
        next = [...next, await uploadClaimFile(file)]
        onChange(next)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : aftercareContent.errors.uploadFailed)
    } finally {
      setUploading(false)
      onBusy(false)
    }
  }

  // Render logic
  const off = disabled || uploading

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="claim-media">
      <h2 id="claim-media" className={ACCOUNT_CARD_TITLE}>
        {copy.media}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {files.map((f) => (
          <li key={f.url} className="flex flex-col items-center">
            <span className={`${TILE} border-ck-line bg-ck-soft`}>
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
              onClick={() => onChange(files.filter((x) => x.url !== f.url))}
              className="inline-flex min-h-11 items-center rounded-sm bg-transparent! px-1! text-[0.8125rem]! text-ck-ink! underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
            >
              {copy.remove}
            </button>
          </li>
        ))}
        {files.length <= CLAIM_PHOTOS ? (
          <li>
            <label
              className={`${TILE} cursor-pointer border-dashed border-ck-line-strong focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed`}
            >
              <CheckoutIcon
                name={uploading ? 'spinner' : 'plus'}
                className={uploading ? 'size-5 animate-spin motion-reduce:animate-none' : 'size-5'}
              />
              {uploading ? copy.uploading : copy.add}
              <input
                type="file"
                multiple
                accept={ACCEPT}
                className="sr-only"
                onChange={handlePick}
                disabled={off}
              />
            </label>
          </li>
        ) : null}
      </ul>
      <p className="text-[0.8125rem] text-ck-muted">{copy.mediaHelp}</p>
      <AccountError message={error} />
    </section>
  )
}
