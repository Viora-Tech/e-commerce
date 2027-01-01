'use client'

import type { FocalPoint } from '@commerce/blocks/media'
import { focalFromPoint, normaliseFocal, nudgeFocal, Picture } from '@commerce/blocks/media'
import type { KeyboardEvent, PointerEvent } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type ImageFocalPreviewProps = {
  url: string
  alt: string
  focal: unknown
  onFocal: (focal: FocalPoint) => void
}

/** Arrow keys move the point 5% at a time, 1% with Shift held. */
const KEY_STEP: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/**
 * The image at its own shape, with the focal point as a white ring (frame 56). Dragging it,
 * a click or the arrow keys move the point; blocks that crop the image keep
 * that spot in view (`object-position`). The pointer is measured
 * against the image itself, not its frame, so the point maps onto the real
 * picture whatever its shape.
 */
export default function ImageFocalPreview({ url, alt, focal, onFocal }: ImageFocalPreviewProps) {
  // Hooks
  const copy = useCopy(customizeContent.image)

  // Event handlers
  const moveTo = (e: PointerEvent<HTMLButtonElement>) => {
    const img = e.currentTarget.querySelector('img')
    if (img) onFocal(focalFromPoint(img.getBoundingClientRect(), e.clientX, e.clientY))
  }

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    moveTo(e)
  }

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) moveTo(e)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = KEY_STEP[e.key]
    if (!step) return
    e.preventDefault()
    const size = e.shiftKey ? 1 : 5
    onFocal(nudgeFocal(focal, step[0] * size, step[1] * size))
  }

  // Render logic
  const point = normaliseFocal(focal) ?? { x: 50, y: 50 }

  return (
    <button
      type="button"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onKeyDown={handleKeyDown}
      aria-label={copy.focalLabel(point.x, point.y)}
      title={copy.focalHint}
      className="relative inline-flex max-w-full cursor-crosshair touch-none select-none rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Picture
        image={{ url, alt }}
        alt={alt}
        width={640}
        height={400}
        sizes="20rem"
        className="pointer-events-none block h-auto max-h-72 w-auto max-w-full rounded-lg object-contain"
      />
      <span
        aria-hidden
        style={{ left: `${point.x}%`, top: `${point.y}%` }}
        className="pointer-events-none absolute size-5.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-3 border-white shadow-md ring-1 ring-black/40"
      />
    </button>
  )
}
