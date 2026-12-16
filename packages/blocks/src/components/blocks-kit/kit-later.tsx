'use client'

import type { ReactNode } from 'react'
import type { LaterLoader } from './later'
import { LaterContext } from './later-scope'
import { useLaterPieces } from './use-later-pieces'

type KitLaterProps = {
  load: LaterLoader
  /** The group's own parts: its buttons and its slot, with kept places in it. */
  children: ReactNode
}

/** Brings a Tabs or Carousel group's later pieces to their kept places (`./later.ts`). */
export default function KitLater({ load, children }: KitLaterProps) {
  // Hooks
  const { mark, scope } = useLaterPieces(load)

  return (
    <LaterContext value={scope}>
      {children}
      <span ref={mark} hidden />
    </LaterContext>
  )
}
