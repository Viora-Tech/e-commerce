'use client'

import type { KeyboardEvent, Ref } from 'react'
import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import Icon from '../../icon'
import Picture from '../../picture'
import { PHOTOS } from './content-page-styles'
import type { KitPhoto } from './kit-photos'

type KitPhotosDialogProps = {
  ref: Ref<HTMLDialogElement>
  photos: KitPhoto[]
  /** The photo on show; null while closed. */
  index: number | null
  onIndex: (index: number) => void
  onClose: () => void
}

/** One photo over the whole window, with Previous, Next and its place among the rest. */
export default function KitPhotosDialog({
  ref,
  photos,
  index,
  onIndex,
  onClose,
}: KitPhotosDialogProps) {
  // Event handlers
  const handleStep = (step: 1 | -1) => {
    if (index !== null) onIndex((index + step + photos.length) % photos.length)
  }
  const handleKey = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === 'ArrowLeft') handleStep(-1)
    if (event.key === 'ArrowRight') handleStep(1)
  }
  const handleClose = (event: { currentTarget: HTMLElement }) =>
    event.currentTarget.closest('dialog')?.close()

  // Render logic
  const photo = index === null ? undefined : photos[index]
  const many = photos.length > 1

  return (
    <dialog
      ref={ref}
      className={PHOTOS.dialog}
      aria-label={copy.ui.photos}
      onClose={onClose}
      onKeyDown={handleKey}
    >
      <div className={PHOTOS.top}>
        <p className={PHOTOS.count} aria-live="polite">
          {index === null ? '' : copy.ui.photoOf(index + 1, photos.length)}
        </p>
        <button
          type="button"
          className={PHOTOS.button}
          aria-label={copy.ui.close}
          onClick={handleClose}
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className={PHOTOS.stage}>
        {photo ? (
          <Picture
            key={photo.url}
            image={photo}
            alt={photo.alt}
            className={PHOTOS.shown}
            sizes="(min-width: 64rem) 100vw, 200vw"
            placeholder={false}
            fill
          />
        ) : null}
      </div>
      {many ? (
        <div className={PHOTOS.nav}>
          <button
            type="button"
            className={PHOTOS.button}
            aria-label={copy.ui.previousPhoto}
            onClick={() => handleStep(-1)}
          >
            <span aria-hidden="true" className={PHOTOS.previous}>
              <Icon name="arrow-right" size={18} />
            </span>
          </button>
          <button
            type="button"
            className={PHOTOS.button}
            aria-label={copy.ui.nextPhoto}
            onClick={() => handleStep(1)}
          >
            <Icon name="arrow-right" size={18} />
          </button>
        </div>
      ) : null}
    </dialog>
  )
}
