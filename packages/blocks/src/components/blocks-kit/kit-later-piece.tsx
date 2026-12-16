'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { BK } from '../blocks-theme/blocks-theme-styles'
import { PIECE_READY_EVENT } from './later'
import { useLater } from './later-scope'

type KitLaterPieceProps = {
  /** The block that goes here. */
  id: string
}

/**
 * The place of a tab or slide that is not in the page yet: a quiet plate, then the block itself.
 * The group's buttons hide and size this element, so it stays the same one throughout.
 */
export default function KitLaterPiece({ id }: KitLaterPieceProps) {
  // Hooks
  const { pieces, failed, request, join } = useLater()
  const ref = useRef<HTMLDivElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: joins once per place.
  useEffect(() => join(id), [id])

  useLayoutEffect(() => {
    if (!(id in pieces)) return
    ref.current?.style.removeProperty('min-height')
    ref.current?.dispatchEvent(new CustomEvent(PIECE_READY_EVENT, { bubbles: true }))
  }, [pieces, id])

  // Render logic
  const ready = id in pieces

  return (
    <div
      ref={ref}
      data-kit-later={ready ? 'ready' : 'waiting'}
      aria-busy={ready ? undefined : !failed}
      className="min-w-0 grid-cols-[minmax(0,1fr)] [&:not([hidden])]:grid"
    >
      {ready ? (
        pieces[id]
      ) : failed ? (
        <div className={`flex flex-col items-center justify-center gap-3 p-6 text-sm ${BK.muted}`}>
          <p>{copy.later.failed}</p>
          <button
            type="button"
            onClick={request}
            className={`cursor-pointer border-0! bg-transparent! p-0! text-(--foreground)! underline ${BK.focus}`}
          >
            {copy.later.retry}
          </button>
        </div>
      ) : (
        <span className="block min-h-24 rounded-(--radius) bg-(--muted) motion-safe:animate-pulse" />
      )}
    </div>
  )
}
