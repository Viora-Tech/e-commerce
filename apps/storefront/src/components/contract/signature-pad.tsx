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
  /** `checkout`: the contract page's look. `portal`: the affiliate portal's shadcn look. */
  look?: 'checkout' | 'portal'
  /** The help line's id, unique on the page. */
  noteId?: string
}

/** Class names per look: the box, its border with and without an error, the texts. */
const LOOKS = {
  checkout: {
    label: CK_LABEL,
    link: CK_LINK,
    box: 'rounded-ck bg-ck-field text-ck-ink',
    line: 'border-ck-line-strong',
    bad: 'border-ck-danger',
    note: 'text-ck-muted',
    noteBad: 'text-ck-danger',
  },
  portal: {
    label: 'text-sm font-medium',
    link: 'cursor-pointer text-sm underline underline-offset-4',
    box: 'rounded-md bg-background text-foreground',
    line: 'border-input',
    bad: 'border-destructive',
    note: 'text-muted-foreground',
    noteBad: 'text-destructive',
  },
} as const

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
  look = 'checkout',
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
  const c = LOOKS[look]
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <span className={c.label}>{label}</span>
        {value.length > 0 ? (
          <button type="button" className={c.link} onClick={() => onChange(() => [])}>
            {clearLabel}
          </button>
        ) : null}
      </div>
      <svg
        role="img"
        aria-label={label}
        aria-describedby={noteId}
        viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
        className={`block aspect-[3/1] w-full cursor-crosshair touch-none border select-none ${c.box} ${error ? c.bad : c.line}`}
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
        className={`scroll-mb-48 text-[0.8125rem] ${error ? c.noteBad : c.note}`}
      >
        {error ?? help}
      </p>
    </div>
  )
}
