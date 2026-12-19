'use client'

import { useRef, useState } from 'react'
import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import Picture from '../../picture'
import { PHOTOS } from './content-page-styles'
import KitPhotosDialog from './kit-photos-dialog'

export type KitPhoto = {
  url: string
  alt: string
  variants?: Record<string, { avif: string; webp: string }> | null | undefined
  width?: number | null | undefined
}

type KitPhotosProps = {
  id?: string | undefined
  photos: KitPhoto[]
  layout: 'feature' | 'even'
}

const SIZES = { first: '(min-width: 48rem) 66vw, 100vw', rest: '(min-width: 48rem) 33vw, 50vw' }

/** Photos in a grid; one opens over the whole window, where the arrow keys move through them. */
export default function KitPhotos({ id, photos, layout }: KitPhotosProps) {
  // Hooks
  const [open, setOpen] = useState<number | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = (index: number) => {
    setOpen(index)
    dialog.current?.showModal()
  }

  // Render logic
  return (
    <div data-block-id={id} className="w-full">
      <ul className={`m-0 list-none p-0 ${PHOTOS[layout] ?? PHOTOS.feature}`}>
        {photos.map((photo, i) => (
          <li key={photo.url} className={PHOTOS.item}>
            <button
              type="button"
              className={PHOTOS.tile}
              aria-label={copy.ui.enlarge(photo.alt, i + 1)}
              aria-haspopup="dialog"
              onClick={() => handleOpen(i)}
            >
              <Picture
                image={photo}
                alt={photo.alt}
                className={PHOTOS.image}
                loading="lazy"
                sizes={i === 0 && layout === 'feature' ? SIZES.first : SIZES.rest}
                fill
              />
            </button>
          </li>
        ))}
      </ul>
      <KitPhotosDialog
        ref={dialog}
        photos={photos}
        index={open}
        onIndex={setOpen}
        onClose={() => setOpen(null)}
      />
    </div>
  )
}
