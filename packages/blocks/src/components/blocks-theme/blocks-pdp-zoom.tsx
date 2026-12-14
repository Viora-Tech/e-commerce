'use client'

import { useEffect, useRef } from 'react'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import type { MediaImage } from '../../types'
import Picture from '../picture'
import { ZOOM } from './blocks-pdp-styles'

type BlocksPdpZoomProps = {
  images: MediaImage[]
  /** The picture to show; null while closed. */
  index: number | null
  title: string
  onClose: () => void
}

/** The zoomed picture: a full-screen dialog (Escape or Close shuts it); a phone pinches it. */
export default function BlocksPdpZoom({ images, index, title, onClose }: BlocksPdpZoomProps) {
  // Hooks
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (index !== null && !d.open) d.showModal()
    if (index === null && d.open) d.close()
  }, [index])

  // Render logic
  const image = index === null ? undefined : images[index]

  return (
    <dialog ref={dialog} className={ZOOM.dialog} onClose={onClose} aria-label={title}>
      <button type="button" className={ZOOM.close} onClick={onClose} aria-label={copy.ui.closeZoom}>
        ×
      </button>
      {image ? (
        <Picture
          image={image}
          alt={image.alt || title}
          sizes="(min-width: 64rem) 100vw, 200vw"
          fill
        />
      ) : null}
    </dialog>
  )
}
