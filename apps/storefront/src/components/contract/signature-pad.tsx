'use client'

import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  type Signature,
  signaturePath,
} from '@commerce/core/contracts'
import { type PointerEvent, useRef } from 'react'
import { CK_LABEL, CK_LINK } from '@/lib/checkout-classes'
import { addPoint, startStroke } from '@/lib/signature-strokes'

type SignaturePadProps = {
  value: Signature
  onChange: (update: (strokes: Signature) => Signature) => void
  label: string
  help: string
  clearLabel: string
  error: string | null
  /** The note's id (help or error under the box); one per page. */
  noteId?: string
}

/** Where the finger is, in the signature box's own units. */
function pointOf(e: PointerEvent<SVGSVGElement>): [number, number] {
  const box = e.currentTarget.getBoundingClientRect()
  return [
    ((e.clientX - box.left) / box.width) * SIGNATURE_WIDTH,
    ((e.clientY - box.top) / box.height) * SIGNATURE_HEIGHT,
  ]
}

/** A box to draw a signature in with a finger, a pen or the mouse; it is kept as points. */
export default function SignaturePad({
  value,
  onChange,
  label,
  help,
  clearLabel,
  error,
  noteId = 'contract-signature-note',
}: SignaturePadProps) {
  // Hooks
  const drawing = useRef(false)

  // Event handlers
  const handleDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = true
    const point = pointOf(e)
    onChange((strokes) => startStroke(strokes, point))
  }
  const handleMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return
    const point = pointOf(e)
    onChange((strokes) => addPoint(strokes, point))
  }
  const handleUp = () => {
    drawing.current = false
  }

  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <span className={CK_LABEL}>{label}</span>
        {value.length > 0 ? (
          <button type="button" className={CK_LINK} onClick={() => onChange(() => [])}>
            {clearLabel}
          </button>
        ) : null}
      </div>
      <svg
        role="img"
        aria-label={label}
        aria-describedby={noteId}
        viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
        className={`block aspect-[3/1] w-full cursor-crosshair touch-none rounded-ck border bg-ck-field text-ck-ink select-none ${error ? 'border-ck-danger' : 'border-ck-line-strong'}`}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
      >
        <path
          d={signaturePath(value)}
          fill="none"
          stroke="currentColor"
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <p
        id={noteId}
        role={error ? 'alert' : undefined}
        className={`scroll-mb-48 text-[0.8125rem] ${error ? 'text-ck-danger' : 'text-ck-muted'}`}
      >
        {error ?? help}
      </p>
    </div>
  )
}
