'use client'

import { createContext, type ReactNode, use } from 'react'

/** What a kept place reads from the group around it (`kit-later.tsx`). */
export type LaterScope = {
  pieces: Record<string, ReactNode>
  /** The last request did not come back. */
  failed: boolean
  /** Asks for every piece of the group that is not here yet. */
  request: () => void
  /** A kept place says it is there; call the answer when it goes. */
  join: (id: string) => () => void
}

export const LaterContext = createContext<LaterScope>({
  pieces: {},
  failed: false,
  request: () => undefined,
  join: () => () => undefined,
})

export const useLater = () => use(LaterContext)
